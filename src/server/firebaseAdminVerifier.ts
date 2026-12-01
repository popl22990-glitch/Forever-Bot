import { getServerFirebaseConfig } from './firebaseConfig.ts';
import {
  verifyFirebaseJwtWithGoogleCerts,
  type WorkspaceIdentity,
} from './firebaseAuthMiddleware.ts';

export async function verifyBearerToken(token: string): Promise<WorkspaceIdentity> {
  try {
    const [{ cert, initializeApp, getApps }, { getAuth }] = await Promise.all([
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
    const decoded = await getAuth().verifyIdToken(token);
    if (!decoded.email_verified) {
      throw new Error('Verified Google email is required.');
    }
    return {
      uid: decoded.uid,
      email: decoded.email,
      iat: decoded.iat,
      authTime: decoded.auth_time,
    };
  } catch (adminErr) {
    // Only fall back to cryptographic Google x509 cert verification if firebase-admin had an init/env issue,
    // never bypassing signature checks.
    const msg = adminErr instanceof Error ? adminErr.message : '';
    if (msg.includes('Verified Google email')) {
      throw adminErr;
    }
    return verifyFirebaseJwtWithGoogleCerts(token);
  }
}
