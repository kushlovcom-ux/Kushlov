import { Alert, View, Pressable } from 'react-native';
import { Input } from '@/components/ui/Input';
import { Button } from '@/components/ui/Button';
import { Text } from '@/components/ui/Text';
import { apiPost, getErrorMessage } from '@/api/client';
import { useAuth } from '@/hooks/useAuth';
import { useState } from 'react';
export function SmsLogin({ link = false }: { link?: boolean }) {
  const [open, setOpen] = useState(false),
    [phone, setPhone] = useState(''),
    [code, setCode] = useState(''),
    [sent, setSent] = useState(false),
    [busy, setBusy] = useState(false);
  const { login } = useAuth();
  const label = link ? 'Link mobile number' : 'Continue with SMS';
  const hint = sent
    ? 'Enter the KLPro Company code sent to +91 ' + phone + '. It expires in 5 minutes.'
    : link
      ? 'Verify your number to sign in by SMS.'
      : 'New numbers create a new account. To keep an existing account, sign in first and link your number in your profile.';
  const action = sent ? (link ? 'Verify and link' : 'Verify and continue') : 'Send code';
  async function submit() {
    if (busy) return;
    setBusy(true);
    try {
      if (!sent) {
        await apiPost(link ? '/auth/sms/link/request' : '/auth/sms/request', { phone });
        setSent(true);
      } else if (link) {
        await apiPost('/auth/sms/link/verify', { phone, code });
        Alert.alert('Mobile number linked');
        setOpen(false);
        setSent(false);
        setCode('');
        setPhone('');
      } else await login({ phone, code });
    } catch (e) {
      Alert.alert('SMS verification', getErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  function reset() {
    setSent(false);
    setCode('');
  }

  return (
    <View style={{ gap: 12, marginVertical: 12 }}>
      <Pressable accessibilityRole="button" disabled={busy} onPress={() => setOpen(!open)}>
        <Text variant="captionBold">{open ? 'Cancel SMS verification' : label}</Text>
      </Pressable>
      {open && (
        <>
          <Text muted>{hint}</Text>
          {sent ? (
            <Input
              label="Six-digit code"
              value={code}
              onChangeText={setCode}
              keyboardType="number-pad"
              maxLength={6}
              autoComplete="sms-otp"
            />
          ) : (
            <Input
              label="Mobile number (+91)"
              keyboardType="phone-pad"
              maxLength={10}
              value={phone}
              onChangeText={setPhone}
            />
          )}
          <Button title={action} onPress={submit} loading={busy} fullWidth />
          {sent && (
            <Pressable disabled={busy} onPress={reset}>
              <Text>Change number or resend after 60 seconds</Text>
            </Pressable>
          )}
        </>
      )}
    </View>
  );
}
