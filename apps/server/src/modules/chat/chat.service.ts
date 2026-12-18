import { Types } from 'mongoose';
import { MessageType, Role, SocketEvents, DiamondTxnReason, GoldTxnReason } from '@kushlov/types';
import { Block, Conversation, Message, MessageCredit, User } from '../../models';
import { ApiError } from '../../utils/ApiError';
import { emitToUser } from '../../socket/io';
import { notifyMessage } from '../../services/notification.service';
import { isUserFocusedOnChat } from '../../services/chat-focus.service';
import {webChatFocused} from '../../socket/feed';
import { assertUsersCanConnect } from '../../services/location.service';
import { spendDiamonds } from '../../services/wallet.service';
import { peerKindForRoles, resolveMessageBilling, type CallPeerKind } from '../../services/pricing.service';

/** Find or create a 1:1 conversation between two users. */
export async function getOrCreateDirectConversation(a: string, b: string) {
  if (a === b) throw ApiError.badRequest('Cannot start a conversation with yourself');

  const blocked = await Block.exists({
    $or: [
      { blocker: a, blocked: b },
      { blocker: b, blocked: a },
    ],
  });
  if (blocked) throw ApiError.forbidden('Conversation not allowed (blocked)');

  await assertUsersCanConnect(a, b);

  const participants = [new Types.ObjectId(a), new Types.ObjectId(b)];
  let conversation = await Conversation.findOne({
    isGroup: false,
    participants: { $all: participants, $size: 2 },
  });
  if (!conversation) {
    conversation = await Conversation.create({ participants, isGroup: false });
  }
  return conversation;
}

interface CreateMessageInput {
  conversationId: string;
  senderId: string;
  type?: MessageType;
  text?: string;
  media?: {
    url: string;
    publicId: string;
    durationSec?: number;
    width?: number;
    height?: number;
    bytes?: number;
    fileName?: string;
    mimeType?: string;
  };
  replyTo?: string;
  forwardedFrom?: string;
}

/**
 * Persist a message, update conversation metadata + unread counters, and push
 * realtime events to the other participants. Used by both REST and Socket.io.
 * All user/host DMs require diamonds; no diamonds ⇒ message is rejected.
 */
export async function createMessage(input: CreateMessageInput) {
  const conversation = await Conversation.findById(input.conversationId);
  if (!conversation) throw ApiError.notFound('Conversation not found');
  if (!conversation.participants.some((p) => p.toString() === input.senderId)) {
    throw ApiError.forbidden('Not a participant of this conversation');
  }

  const recipientId = conversation.participants
    .map((p) => p.toString())
    .find((id) => id !== input.senderId);

  if (recipientId) {
    const [sender, recipient] = await Promise.all([
      User.findById(input.senderId).select('role'),
      User.findById(recipientId).select('role messagePrice isHostApproved'),
    ]);
    if (!sender || !recipient) {
      throw ApiError.badRequest('Unable to bill this message');
    }

    const peerKind: CallPeerKind | null = peerKindForRoles(sender.role, recipient.role);
    if (!peerKind) {
      throw ApiError.forbidden('Messaging is not allowed between these accounts');
    }

    const billing = await resolveMessageBilling(recipient, peerKind);
    const creditHost = recipient.role === Role.Host ? recipientId : undefined;

    if (billing.diamondsPerMessage > 0) {
      await spendDiamonds({
        userId: input.senderId,
        hostId: creditHost,
        amount: billing.diamondsPerMessage,
        diamondReason: DiamondTxnReason.DirectMessage,
        goldReason: creditHost ? GoldTxnReason.DirectMessage : undefined,
        reference: conversation._id,
        referenceModel: 'Conversation',
      });
    } else if (billing.messagesPerDiamond > 0) {
      let credit = await MessageCredit.findOne({
        user: input.senderId,
        host: recipientId,
      });
      if (!credit || credit.remaining <= 0) {
        await spendDiamonds({
          userId: input.senderId,
          hostId: creditHost,
          amount: 1,
          diamondReason: DiamondTxnReason.DirectMessage,
          goldReason: creditHost ? GoldTxnReason.DirectMessage : undefined,
          reference: conversation._id,
          referenceModel: 'Conversation',
          meta: { messagesPerDiamond: billing.messagesPerDiamond, peerKind },
        });
        if (!credit) {
          credit = await MessageCredit.create({
            user: input.senderId,
            host: recipientId,
            remaining: billing.messagesPerDiamond,
          });
        } else {
          credit.remaining = billing.messagesPerDiamond;
        }
      }
      credit.remaining -= 1;
      await credit.save();
    } else {
      throw ApiError.badRequest('Messaging requires diamonds. Buy diamonds to continue.');
    }
  }

  const message = await Message.create({
    conversation: conversation._id,
    sender: input.senderId,
    type: input.type ?? MessageType.Text,
    text: input.text,
    media: input.media,
    replyTo: input.replyTo,
    forwardedFrom: input.forwardedFrom,
    readBy: [input.senderId],
  });

  conversation.lastMessage = message._id;
  conversation.lastMessageAt = new Date();
  for (const participant of conversation.participants) {
    const id = participant.toString();
    if (id !== input.senderId) {
      conversation.unread.set(id, (conversation.unread.get(id) ?? 0) + 1);
    }
  }
  await conversation.save();

  const populated = await message.populate('sender', 'displayName username avatarUrl');
  const senderDoc = populated.sender as unknown as {
    displayName?: string;
    _id?: { toString(): string };
  };
  const senderName = senderDoc?.displayName || 'Someone';
  const preview =
    input.text?.replace(/\s+/g, ' ').trim().slice(0, 120) ||
    (input.type === MessageType.Image
      ? 'Sent a photo'
      : input.type === MessageType.Voice
        ? 'Sent a voice note'
        : input.type === MessageType.Video
          ? 'Sent a video'
          : input.type === MessageType.File
            ? `Sent a file${input.media?.fileName ? `: ${input.media.fileName}` : ''}`
            : 'Sent you an attachment');

  for (const participant of conversation.participants) {
    const id = participant.toString();
    if (id !== input.senderId) {
      emitToUser(id, SocketEvents.MessageNew, populated);
      // Push only when recipient is not actively viewing this conversation
      // (Socket.IO still delivers MessageNew for in-app UI).
      if (!isUserFocusedOnChat(id, conversation._id.toString()) && !(await webChatFocused(id,conversation._id.toString()))) {
        await notifyMessage({
          userId: id,
          senderId: input.senderId,
          senderName,
          conversationId: conversation._id.toString(),
          messageId: String((populated as { _id?: unknown })._id ?? ''),
          preview,
        });
      }
    }
  }

  return populated;
}
