import { mongo } from 'mongoose';

// Explicit target only. Never load application .env, register Mongoose models,
// build indexes, print personal data or write migration flags in the audit.
export async function auditAuth(db: mongo.Db) {
  const hello = await db.admin().command({ hello: 1 });
  const users = db.collection('users');
  const indexes = await users.indexes();
  const unique = ['email', 'verifiedPhone', 'username', 'firebaseUid'].filter((field) =>
    indexes.some((i) => i.unique && i.key[field] === 1 && Object.keys(i.key).length === 1),
  );
  async function conflicts(field: string) {
    const [row] = await users
      .aggregate([
        { $match: { [field]: { $type: 'string' } } },
        {
          $group: {
            _id:
              field === 'email' || field === 'username' ? { $toLower: '$' + field } : '$' + field,
            count: { $sum: 1 },
          },
        },
        { $match: { count: { $gt: 1 } } },
        { $count: 'groups' },
      ])
      .toArray();
    return row?.groups ?? 0;
  }
  const duplicates: Record<string, number> = {};
  for (const field of ['email', 'verifiedPhone', 'username', 'firebaseUid'])
    duplicates[field] = await conflicts(field);
  const [counts] = await users
    .aggregate([
      {
        $lookup: {
          from: 'profiles',
          localField: '_id',
          foreignField: 'user',
          as: 'p',
          pipeline: [{ $project: { dob: 1, gender: 1 } }],
        },
      },
      {
        $lookup: {
          from: 'wallets',
          localField: '_id',
          foreignField: 'user',
          as: 'w',
          pipeline: [{ $project: { _id: 1 } }],
        },
      },
      {
        $group: {
          _id: null,
          accounts: { $sum: 1 },
          withoutWallet: { $sum: { $cond: [{ $eq: [{ $size: '$w' }, 0] }, 1, 0] } },
          multipleWallets: { $sum: { $cond: [{ $gt: [{ $size: '$w' }, 1] }, 1, 0] } },
          missingBirthday: { $sum: { $cond: [{ $first: '$p.dob' }, 0, 1] } },
          missingGender: {
            $sum: { $cond: [{ $ifNull: ['$gender', { $first: '$p.gender' }] }, 0, 1] },
          },
          placeholderNames: {
            $sum: {
              $cond: [
                {
                  $regexMatch: {
                    input: { $ifNull: ['$displayName', ''] },
                    regex: /^user_[a-f0-9]{12}$/i,
                  },
                },
                1,
                0,
              ],
            },
          },
          placeholderEmail: {
            $sum: {
              $cond: [
                { $regexMatch: { input: { $ifNull: ['$email', ''] }, regex: /@phone\.invalid$/i } },
                1,
                0,
              ],
            },
          },
        },
      },
    ])
    .toArray();
  return {
    transactionTopology: !!hello.setName || hello.msg === 'isdbgrid',
    unique,
    duplicates,
    counts,
  };
}
async function main() {
  const uri = process.env.AUTH_AUDIT_URI;
  if (!uri) throw Error('Supply AUTH_AUDIT_URI for the intended read-only database.');
  const client = new mongo.MongoClient(uri, { serverSelectionTimeoutMS: 8000 });
  try {
    const result = await auditAuth(client.db());
    if (process.argv.includes('--release')) {
      if (!result.transactionTopology || Object.values(result.duplicates).some(Boolean) ||
          !result.counts?.accounts || result.counts.multipleWallets) {
        throw Error('Enrollment preflight failed');
      }
      console.log('Enrollment preflight passed');
    } else {
      console.log(JSON.stringify(result, null, 2));
    }
  } finally {
    await client.close();
  }
}
if (process.argv[1]?.endsWith('audit-auth.ts'))
  void main().catch(() => {
    console.error('Audit failed. Check AUTH_AUDIT_URI and read permissions.');
    process.exitCode = 1;
  });
