import { auth } from './firebase';

export type CreatePaymentResponse = {
  orderId: string;
  fineId: string;
  amount: number;
  currency: 'IDR';
  status: 'pending';
  snapToken: string;
  redirectUrl: string;
  expiresAt: string;
};

export type SyncPaymentStatusResponse = {
  orderId: string;
  fineId: string;
  paymentStatus: 'pending' | 'success' | 'failed';
  fineStatus: 'unpaid' | 'pending' | 'paid' | 'failed';
  paymentType: string | null;
  paidAt: string | null;
};

export function getPaymentApiBaseUrl(): string {
  const raw = process.env.EXPO_PUBLIC_PAYMENT_API_URL?.trim() ?? '';
  if (!raw) {
    throw new Error('URL layanan pembayaran (EXPO_PUBLIC_PAYMENT_API_URL) belum dikonfigurasi.');
  }
  return raw.replace(/\/+$/, '');
}

async function getAuthHeader(): Promise<string> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Silakan masuk kembali untuk melanjutkan pembayaran.');
  }
  const token = await user.getIdToken();
  return `Bearer ${token}`;
}

async function parseErrorMessage(response: Response, fallback: string): Promise<string> {
  try {
    const body = (await response.json()) as { message?: string; error?: string };
    if (body?.message) return body.message;
    if (body?.error === 'ALREADY_PAID') return 'Tagihan ini sudah lunas.';
    if (body?.error === 'FINE_NOT_FOUND') return 'Tagihan denda tidak ditemukan.';
    if (body?.error === 'UNAUTHORIZED' || body?.error === 'FORBIDDEN') {
      return 'Kamu tidak memiliki akses untuk memproses tagihan ini.';
    }
  } catch {
    // Ignore non-JSON error bodies
  }
  if (response.status === 409) return 'Tagihan ini sudah lunas.';
  if (response.status === 401 || response.status === 403) {
    return 'Kamu tidak memiliki akses untuk memproses tagihan ini.';
  }
  return fallback;
}

export async function createPaymentTransaction(fineId: string): Promise<CreatePaymentResponse> {
  const baseUrl = getPaymentApiBaseUrl();
  const authorization = await getAuthHeader();

  const response = await fetch(`${baseUrl}/api/payments/create`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: authorization,
    },
    body: JSON.stringify({ fineId }),
  });

  if (!response.ok) {
    throw new Error(
      await parseErrorMessage(response, 'Gagal membuat transaksi pembayaran Midtrans.'),
    );
  }

  return (await response.json()) as CreatePaymentResponse;
}

export async function syncPaymentStatus(orderId: string): Promise<SyncPaymentStatusResponse> {
  const baseUrl = getPaymentApiBaseUrl();
  const authorization = await getAuthHeader();

  const response = await fetch(`${baseUrl}/api/payments/${encodeURIComponent(orderId)}/status`, {
    method: 'GET',
    headers: {
      Authorization: authorization,
    },
  });

  if (!response.ok) {
    throw new Error(
      await parseErrorMessage(response, 'Gagal memeriksa status pembayaran ke server.'),
    );
  }

  return (await response.json()) as SyncPaymentStatusResponse;
}
