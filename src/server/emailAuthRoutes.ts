import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import type express from 'express';
import nodemailer from 'nodemailer';
import { getServerFirebaseConfig } from './firebaseConfig.ts';

type OtpPurpose = 'register' | 'verify_existing';

interface StoredOtpRecord {
  key: string;
  email: string;
  purpose: OtpPurpose;
  salt: string;
  codeHash: string;
  expiresAtMs: number;
  resendAfterMs: number;
  attempts: number;
  createdAtMs: number;
}

const OTP_TTL_MS = 10 * 60 * 1000;
const RESEND_COOLDOWN_MS = 60 * 1000;
const MAX_OTP_ATTEMPTS = 5;

const IS_SERVERLESS = Boolean(
  process.env.VERCEL || process.env.VERCEL_ENV || process.env.AWS_LAMBDA_FUNCTION_NAME
);
const OTP_STORE_PATH = IS_SERVERLESS
  ? path.join(os.tmpdir(), 'foreverbot-email-otp.json')
  : path.resolve(process.cwd(), '.data', 'email-otp-store.json');

const otpMemoryStore = new Map<string, StoredOtpRecord>();
let otpStoreLoaded = false;

function loadOtpStore(): void {
  if (otpStoreLoaded) return;
  otpStoreLoaded = true;
  try {
    if (!fs.existsSync(OTP_STORE_PATH)) return;
    const raw = fs.readFileSync(OTP_STORE_PATH, 'utf8');
    const parsed = JSON.parse(raw) as Record<string, StoredOtpRecord>;
    const now = Date.now();
    for (const [k, rec] of Object.entries(parsed)) {
      if (rec && rec.expiresAtMs > now) {
        otpMemoryStore.set(k, rec);
      }
    }
  } catch {
    // Ignore corrupted cache file
  }
}

function saveOtpStore(): void {
  const now = Date.now();
  const obj: Record<string, StoredOtpRecord> = {};
  for (const [k, rec] of otpMemoryStore.entries()) {
    if (rec.expiresAtMs > now) {
      obj[k] = rec;
    } else {
      otpMemoryStore.delete(k);
    }
  }
  try {
    const dir = path.dirname(OTP_STORE_PATH);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.writeFileSync(OTP_STORE_PATH, JSON.stringify(obj, null, 2), { mode: 0o600 });
  } catch {
    // Non-fatal in read-only runtimes
  }
}

function normalizeEmail(raw: unknown): string {
  return String(raw || '').trim().toLowerCase();
}

function isValidEmail(email: string): boolean {
  if (!email || email.length > 254) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email);
}

function hashOtpCode(salt: string, code: string): string {
  return crypto.createHash('sha256').update(`${salt}:${code}`).digest('hex');
}

function verifyOtpHash(rec: StoredOtpRecord, candidateCode: string): boolean {
  const candidateHash = hashOtpCode(rec.salt, candidateCode);
  const a = Buffer.from(rec.codeHash, 'hex');
  const b = Buffer.from(candidateHash, 'hex');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

async function getAdminAuthInstance() {
  const [{ cert, getApp, getApps, initializeApp }, { getAuth }] = await Promise.all([
    import('firebase-admin/app'),
    import('firebase-admin/auth'),
  ]);
  if (!getApps().length) {
    const firebaseConfig = getServerFirebaseConfig();
    const saJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
    if (saJson) {
      const parsed = JSON.parse(saJson) as Record<string, string>;
      initializeApp({
        credential: cert(parsed),
        projectId: parsed.project_id || firebaseConfig.projectId,
      });
    } else {
      initializeApp({ projectId: firebaseConfig.projectId });
    }
  }
  return getAuth(getApp());
}

function isAdminIamOrInitError(err: unknown): boolean {
  const code = String((err as { code?: string })?.code || '');
  const msg = String((err as Error)?.message || '').toLowerCase();
  return (
    code === 'auth/internal-error' ||
    code === 'app/invalid-credential' ||
    msg.includes('permission') ||
    msg.includes('credential') ||
    msg.includes('insufficient') ||
    msg.includes('forbidden') ||
    msg.includes('access token')
  );
}

interface EmailAccountLookup {
  exists: boolean;
  uid?: string;
  emailVerified?: boolean;
  providers: string[];
  adminAvailable: boolean;
}

async function lookupEmailAccount(email: string): Promise<EmailAccountLookup> {
  try {
    const adminAuth = await getAdminAuthInstance();
    const userRecord = await adminAuth.getUserByEmail(email);
    return {
      exists: true,
      uid: userRecord.uid,
      emailVerified: userRecord.emailVerified,
      providers: userRecord.providerData.map((p) => p.providerId),
      adminAvailable: true,
    };
  } catch (err) {
    const code = String((err as { code?: string })?.code || '');
    if (code === 'auth/user-not-found') {
      return {
        exists: false,
        providers: [],
        adminAvailable: true,
      };
    }
    if (!isAdminIamOrInitError(err)) {
      throw err;
    }
  }

  // Fallback check via Firebase Identity Toolkit REST API using project's public API key
  const { apiKey } = getServerFirebaseConfig();
  const res = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:createAuthUri?key=${encodeURIComponent(apiKey)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        identifier: email,
        continueUri: 'https://gen-lang-client-0250089335.web.app',
      }),
    }
  );

  if (!res.ok) {
    return { exists: false, providers: [], adminAvailable: false };
  }

  const data = (await res.json()) as {
    registered?: boolean;
    signinMethods?: string[];
  };
  return {
    exists: Boolean(data.registered),
    providers: Array.isArray(data.signinMethods) ? data.signinMethods : [],
    adminAvailable: false,
  };
}

interface ResolvedSmtpConfig {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
  from: string;
}

function stripEnvQuotes(raw: unknown): string {
  return String(raw || '')
    .trim()
    .replace(/^["']|["']$/g, '')
    .trim();
}

function getSmtpConfig(): ResolvedSmtpConfig | null {
  const user = stripEnvQuotes(process.env.SMTP_USER);
  let pass = stripEnvQuotes(process.env.SMTP_PASS);
  const rawHost = stripEnvQuotes(process.env.SMTP_HOST);
  const isGmailUser = user.toLowerCase().endsWith('@gmail.com');
  const host = rawHost || (isGmailUser ? 'smtp.gmail.com' : '');

  if (!host || !user || !pass) {
    return null;
  }

  if (host.toLowerCase() === 'smtp.gmail.com') {
    pass = pass.replace(/\s+/g, '');
  }

  const rawPort = Number(stripEnvQuotes(process.env.SMTP_PORT) || (host === 'smtp.gmail.com' ? 465 : 587));
  const port = Number.isFinite(rawPort) && rawPort > 0 ? rawPort : 587;
  const secureEnv = stripEnvQuotes(process.env.SMTP_SECURE).toLowerCase();
  const secure =
    secureEnv === 'true' ? true : secureEnv === 'false' ? false : port === 465;
  const from = stripEnvQuotes(process.env.SMTP_FROM) || `ForeverBot <${user}>`;

  return { host, port, secure, user, pass, from };
}

async function sendOtpEmail(toEmail: string, otpCode: string, purpose: OtpPurpose): Promise<void> {
  const smtp = getSmtpConfig();
  if (!smtp) {
    const err = new Error('SMTP email service is not configured on the server.');
    (err as Error & { code?: string }).code = 'SMTP_NOT_CONFIGURED';
    throw err;
  }

  const transporter = nodemailer.createTransport({
    host: smtp.host,
    port: smtp.port,
    secure: smtp.secure,
    auth: {
      user: smtp.user,
      pass: smtp.pass,
    },
  });

  const actionTitle =
    purpose === 'register'
      ? 'Verify Your Email to Complete Registration'
      : 'Verify Your ForeverBot Account Email';

  const html = `
    <div style="font-family: 'Segoe UI', Arial, sans-serif; max-width: 520px; margin: 0 auto; background: #0B0608; color: #FAF7F2; border: 1px solid #D4AF37; border-radius: 16px; overflow: hidden;">
      <div style="background: linear-gradient(135deg, #991B1B, #B45309); padding: 20px 24px;">
        <h1 style="margin: 0; font-size: 18px; color: #FFFFFF; letter-spacing: 0.5px;">FOREVER BOT</h1>
        <p style="margin: 4px 0 0; font-size: 12px; color: #FDE68A;">${actionTitle}</p>
      </div>
      <div style="padding: 24px;">
        <p style="margin: 0 0 14px; font-size: 14px; line-height: 1.6; color: #E5D5CF;">
          Use the 6-digit verification code below to verify your email address:
        </p>
        <div style="background: #140A0D; border: 1px solid rgba(212, 175, 55, 0.45); border-radius: 12px; padding: 18px; text-align: center; margin: 16px 0;">
          <span style="font-family: monospace; font-size: 32px; font-weight: 700; letter-spacing: 8px; color: #FDE68A;">
            ${otpCode}
          </span>
        </div>
        <p style="margin: 0 0 8px; font-size: 12px; color: #C7B7B2;">
          This verification code expires in <strong>10 minutes</strong>.
        </p>
        <p style="margin: 0; font-size: 12px; color: #9C8B86;">
          If you did not request this code, you can safely ignore this email.
        </p>
      </div>
    </div>
  `;

  const text = `FOREVER BOT - ${actionTitle}\n\nYour verification code: ${otpCode}\n\nThis code expires in 10 minutes. If you did not request this, please ignore this email.`;

  await transporter.sendMail({
    from: smtp.from,
    to: toEmail,
    subject: `${otpCode} is your ForeverBot verification code`,
    text,
    html,
  });
}

function issueOtpRecord(email: string, purpose: OtpPurpose): {
  record: StoredOtpRecord;
  otpCode: string;
} {
  loadOtpStore();
  const key = `${purpose}:${email}`;
  const now = Date.now();
  const existing = otpMemoryStore.get(key);
  if (existing && existing.resendAfterMs > now) {
    const retryAfterSeconds = Math.max(1, Math.ceil((existing.resendAfterMs - now) / 1000));
    const err = new Error(
      `Please wait ${retryAfterSeconds} seconds before requesting another verification code.`
    );
    (err as Error & { code?: string; retryAfterSeconds?: number }).code = 'RESEND_COOLDOWN';
    (err as Error & { retryAfterSeconds?: number }).retryAfterSeconds = retryAfterSeconds;
    throw err;
  }

  const otpCode = crypto.randomInt(100000, 1000000).toString();
  const salt = crypto.randomBytes(16).toString('hex');
  const record: StoredOtpRecord = {
    key,
    email,
    purpose,
    salt,
    codeHash: hashOtpCode(salt, otpCode),
    expiresAtMs: now + OTP_TTL_MS,
    resendAfterMs: now + RESEND_COOLDOWN_MS,
    attempts: 0,
    createdAtMs: now,
  };
  otpMemoryStore.set(key, record);
  saveOtpStore();
  return { record, otpCode };
}

function validateAndConsumeOtp(
  email: string,
  purpose: OtpPurpose,
  rawCode: string,
  consumeImmediately = false
): { ok: true; key: string } | { ok: false; status: number; code: string; error: string } {
  loadOtpStore();
  const key = `${purpose}:${email}`;
  const rec = otpMemoryStore.get(key);
  const cleanCode = rawCode.replace(/\s+/g, '').trim();

  if (!/^\d{6}$/.test(cleanCode)) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_OTP_FORMAT',
      error: 'Please enter a valid 6-digit verification code.',
    };
  }

  if (!rec) {
    return {
      ok: false,
      status: 400,
      code: 'OTP_NOT_FOUND',
      error: 'No active verification code found. Please request a new code.',
    };
  }

  if (Date.now() > rec.expiresAtMs) {
    otpMemoryStore.delete(key);
    saveOtpStore();
    return {
      ok: false,
      status: 410,
      code: 'OTP_EXPIRED',
      error: 'Verification code has expired. Please request a new code.',
    };
  }

  if (rec.attempts >= MAX_OTP_ATTEMPTS) {
    otpMemoryStore.delete(key);
    saveOtpStore();
    return {
      ok: false,
      status: 429,
      code: 'OTP_TOO_MANY_ATTEMPTS',
      error: 'Too many invalid code attempts. Please request a new verification code.',
    };
  }

  if (!verifyOtpHash(rec, cleanCode)) {
    rec.attempts += 1;
    saveOtpStore();
    return {
      ok: false,
      status: 400,
      code: 'INVALID_OTP',
      error: `Incorrect verification code. ${Math.max(0, MAX_OTP_ATTEMPTS - rec.attempts)} attempt(s) remaining.`,
    };
  }

  if (consumeImmediately) {
    otpMemoryStore.delete(key);
    saveOtpStore();
  }
  return { ok: true, key };
}

export function mountEmailAuthRoutes(
  app: express.Express,
  createRateLimiter: (maxRequests: number, windowMs: number) => express.RequestHandler
): void {
  const authOtpLimiter = createRateLimiter(20, 15 * 60 * 1000);

  // Step 1 of Registration: Validate credentials, ensure email is unused, and send real 6-digit code
  app.post('/api/auth/register/send-code', authOtpLimiter, async (req, res) => {
    try {
      const body = (req.body || {}) as {
        email?: string;
        password?: string;
        confirmPassword?: string;
      };
      const email = normalizeEmail(body.email);
      const password = String(body.password || '');
      const confirmPassword = String(body.confirmPassword || '');

      if (!isValidEmail(email)) {
        res.status(400).json({
          ok: false,
          code: 'INVALID_EMAIL',
          error: 'Please enter a valid email address.',
        });
        return;
      }
      if (password.length < 6) {
        res.status(400).json({
          ok: false,
          code: 'WEAK_PASSWORD',
          error: 'Password must be at least 6 characters long.',
        });
        return;
      }
      if (password !== confirmPassword) {
        res.status(400).json({
          ok: false,
          code: 'PASSWORD_MISMATCH',
          error: 'Password and Confirm Password do not match.',
        });
        return;
      }

      const account = await lookupEmailAccount(email);
      if (account.exists) {
        const hasGoogle = account.providers.includes('google.com');
        res.status(409).json({
          ok: false,
          code: hasGoogle ? 'EMAIL_EXISTS_GOOGLE' : 'EMAIL_ALREADY_EXISTS',
          providers: account.providers,
          error: hasGoogle
            ? 'An account with this email already uses Google Sign-In. Click "Continue with Google" to log in.'
            : 'An account with this email already exists. Please sign in instead.',
        });
        return;
      }

      if (!getSmtpConfig()) {
        res.status(503).json({
          ok: false,
          code: 'SMTP_NOT_CONFIGURED',
          error:
            'Email delivery service (SMTP) is not configured on this server yet. Contact the administrator or continue with Google Sign-In.',
        });
        return;
      }

      const { record, otpCode } = issueOtpRecord(email, 'register');
      try {
        await sendOtpEmail(email, otpCode, 'register');
      } catch (mailErr) {
        otpMemoryStore.delete(record.key);
        saveOtpStore();
        res.status(502).json({
          ok: false,
          code: 'SMTP_SEND_FAILED',
          error:
            mailErr instanceof Error
              ? `Failed to send verification email: ${mailErr.message}`
              : 'Failed to deliver verification email.',
        });
        return;
      }

      res.json({
        ok: true,
        expiresInSeconds: Math.floor(OTP_TTL_MS / 1000),
        resendCooldownSeconds: Math.floor(RESEND_COOLDOWN_MS / 1000),
      });
    } catch (error) {
      const errCode = String((error as { code?: string })?.code || '');
      if (errCode === 'RESEND_COOLDOWN') {
        res.status(429).json({
          ok: false,
          code: 'RESEND_COOLDOWN',
          retryAfterSeconds: (error as { retryAfterSeconds?: number }).retryAfterSeconds || 60,
          error: (error as Error).message,
        });
        return;
      }
      res.status(500).json({
        ok: false,
        code: 'AUTH_SEND_CODE_ERROR',
        error: error instanceof Error ? error.message : 'Unable to send verification code.',
      });
    }
  });

  // Step 2 of Registration: Verify 6-digit OTP and create Firebase user with emailVerified: true
  app.post('/api/auth/register/verify-code', authOtpLimiter, async (req, res) => {
    try {
      const body = (req.body || {}) as {
        email?: string;
        code?: string;
        password?: string;
        displayName?: string;
      };
      const email = normalizeEmail(body.email);
      const code = String(body.code || '');
      const password = String(body.password || '');
      const displayName = String(body.displayName || '').trim().slice(0, 120);

      if (!isValidEmail(email)) {
        res.status(400).json({
          ok: false,
          code: 'INVALID_EMAIL',
          error: 'Invalid email address.',
        });
        return;
      }
      if (password.length < 6) {
        res.status(400).json({
          ok: false,
          code: 'WEAK_PASSWORD',
          error: 'Password must be at least 6 characters long.',
        });
        return;
      }

      const check = validateAndConsumeOtp(email, 'register', code, false);
      if (check.ok === false) {
        res.status(check.status).json({
          ok: false,
          code: check.code,
          error: check.error,
        });
        return;
      }

      try {
        const adminAuth = await getAdminAuthInstance();
        const created = await adminAuth.createUser({
          email,
          password,
          displayName: displayName || email.split('@')[0] || 'User',
          emailVerified: true,
        });

        otpMemoryStore.delete(check.key);
        saveOtpStore();

        let customToken = '';
        try {
          customToken = await adminAuth.createCustomToken(created.uid);
        } catch {
          // Runtime may lack iam.serviceAccounts.signBlob permission; client can sign in via password directly
        }

        res.json({
          ok: true,
          uid: created.uid,
          email: created.email,
          customToken: customToken || undefined,
          needsPasswordSignIn: !customToken,
        });
      } catch (adminErr) {
        const errCode = String((adminErr as { code?: string })?.code || '');
        if (errCode === 'auth/email-already-exists') {
          otpMemoryStore.delete(check.key);
          saveOtpStore();
          res.status(409).json({
            ok: false,
            code: 'EMAIL_ALREADY_EXISTS',
            error: 'An account with this email already exists. Please sign in instead.',
          });
          return;
        }
        if (errCode === 'auth/invalid-password') {
          res.status(400).json({
            ok: false,
            code: 'WEAK_PASSWORD',
            error: 'Password is invalid or too weak (minimum 6 characters).',
          });
          return;
        }
        if (isAdminIamOrInitError(adminErr)) {
          res.status(503).json({
            ok: false,
            code: 'FIREBASE_ADMIN_IAM_REQUIRED',
            error:
              'Server Firebase Admin Auth permissions are not enabled yet (roles/firebaseauth.admin or FIREBASE_SERVICE_ACCOUNT_JSON required).',
          });
          return;
        }
        throw adminErr;
      }
    } catch (error) {
      res.status(500).json({
        ok: false,
        code: 'REGISTER_VERIFY_FAILED',
        error: error instanceof Error ? error.message : 'Unable to complete account registration.',
      });
    }
  });

  // Unverified Existing Account: Send verification OTP
  app.post('/api/auth/verification/send-code', authOtpLimiter, async (req, res) => {
    try {
      const email = normalizeEmail((req.body as { email?: string })?.email);
      if (!isValidEmail(email)) {
        res.status(400).json({
          ok: false,
          code: 'INVALID_EMAIL',
          error: 'Please enter a valid email address.',
        });
        return;
      }

      const account = await lookupEmailAccount(email);
      if (!account.exists) {
        res.status(404).json({
          ok: false,
          code: 'USER_NOT_FOUND',
          error: 'No account found with this email address.',
        });
        return;
      }
      if (account.emailVerified) {
        res.status(400).json({
          ok: false,
          code: 'ALREADY_VERIFIED',
          error: 'This email address is already verified. You can sign in now.',
        });
        return;
      }
      if (!getSmtpConfig()) {
        res.status(503).json({
          ok: false,
          code: 'SMTP_NOT_CONFIGURED',
          error: 'Email delivery service (SMTP) is not configured on this server yet.',
        });
        return;
      }

      const { record, otpCode } = issueOtpRecord(email, 'verify_existing');
      try {
        await sendOtpEmail(email, otpCode, 'verify_existing');
      } catch (mailErr) {
        otpMemoryStore.delete(record.key);
        saveOtpStore();
        res.status(502).json({
          ok: false,
          code: 'SMTP_SEND_FAILED',
          error:
            mailErr instanceof Error
              ? `Failed to send verification email: ${mailErr.message}`
              : 'Failed to deliver verification email.',
        });
        return;
      }

      res.json({
        ok: true,
        expiresInSeconds: Math.floor(OTP_TTL_MS / 1000),
        resendCooldownSeconds: Math.floor(RESEND_COOLDOWN_MS / 1000),
      });
    } catch (error) {
      const errCode = String((error as { code?: string })?.code || '');
      if (errCode === 'RESEND_COOLDOWN') {
        res.status(429).json({
          ok: false,
          code: 'RESEND_COOLDOWN',
          retryAfterSeconds: (error as { retryAfterSeconds?: number }).retryAfterSeconds || 60,
          error: (error as Error).message,
        });
        return;
      }
      res.status(500).json({
        ok: false,
        error: error instanceof Error ? error.message : 'Unable to send verification code.',
      });
    }
  });

  // Unverified Existing Account: Verify OTP and mark emailVerified = true
  app.post('/api/auth/verification/verify-code', authOtpLimiter, async (req, res) => {
    try {
      const body = (req.body || {}) as { email?: string; code?: string };
      const email = normalizeEmail(body.email);
      const code = String(body.code || '');

      if (!isValidEmail(email)) {
        res.status(400).json({ ok: false, code: 'INVALID_EMAIL', error: 'Invalid email address.' });
        return;
      }

      const check = validateAndConsumeOtp(email, 'verify_existing', code, false);
      if (check.ok === false) {
        res.status(check.status).json({
          ok: false,
          code: check.code,
          error: check.error,
        });
        return;
      }

      try {
        const adminAuth = await getAdminAuthInstance();
        const userRecord = await adminAuth.getUserByEmail(email);
        await adminAuth.updateUser(userRecord.uid, { emailVerified: true });
        otpMemoryStore.delete(check.key);
        saveOtpStore();
        res.json({ ok: true });
      } catch (adminErr) {
        if (isAdminIamOrInitError(adminErr)) {
          res.status(503).json({
            ok: false,
            code: 'FIREBASE_ADMIN_IAM_REQUIRED',
            error:
              'Server Firebase Admin Auth permissions are not enabled yet (roles/firebaseauth.admin or FIREBASE_SERVICE_ACCOUNT_JSON required).',
          });
          return;
        }
        throw adminErr;
      }
    } catch (error) {
      res.status(500).json({
        ok: false,
        error: error instanceof Error ? error.message : 'Verification failed.',
      });
    }
  });
}
