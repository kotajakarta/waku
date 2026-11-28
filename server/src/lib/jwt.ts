import jwt from 'jsonwebtoken';

export interface AuthTokenPayload {
  sub: string;
  username: string;
  role: 'ADMIN' | 'USER';
}

export function signAuthToken(payload: AuthTokenPayload, secret: string): string {
  return jwt.sign(payload, secret, { expiresIn: '7d' });
}

export function verifyAuthToken(token: string, secret: string): AuthTokenPayload {
  const decoded = jwt.verify(token, secret);
  if (typeof decoded !== 'object' || decoded === null) {
    throw new Error('Invalid token payload');
  }
  const record = decoded as Record<string, unknown>;
  if (
    typeof record.sub !== 'string' ||
    typeof record.username !== 'string' ||
    (record.role !== 'ADMIN' && record.role !== 'USER')
  ) {
    throw new Error('Malformed token claims');
  }
  return {
    sub: record.sub,
    username: record.username,
    role: record.role,
  };
}
