import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { paymentsApi } from '@/api/payments';
import { walletApi } from '@/api/wallet';
import { queryKeys } from '@/constants/queryKeys';
import { buyDiamonds } from '@/services/buyDiamonds';
import { useAuthStore } from '@/store/auth';
import { Role } from '@/types';

export function useWallet() {
  const token = useAuthStore((s) => s.accessToken);
  const user = useAuthStore((s) => s.user);
  const qc = useQueryClient();

  const wallet = useQuery({
    queryKey: queryKeys.wallet,
    queryFn: () => walletApi.get(),
    enabled: !!token,
  });

  const packages = useQuery({
    queryKey: queryKeys.packages,
    queryFn: async () => {
      const data = await paymentsApi.packages();
      return Array.isArray(data) ? { packages: data, razorpayKeyId: null } : data;
    },
    enabled: !!token && user?.role !== Role.Host,
  });

  const diamondTx = useQuery({
    queryKey: queryKeys.diamondTx(1),
    queryFn: () => walletApi.diamondTransactions({ page: 1, limit: 30 }),
    enabled: !!token,
  });

  const purchase = useMutation({
    mutationFn: (packageId: string) =>
      buyDiamonds(packageId, { email: user?.email, name: user?.displayName }, packages.data?.razorpayKeyId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: queryKeys.wallet });
      qc.invalidateQueries({ queryKey: queryKeys.diamondTx(1) });
    },
  });

  return { wallet, packages, diamondTx, purchase };
}
