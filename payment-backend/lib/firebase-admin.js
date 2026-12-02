'use strict';

const { applicationDefault, cert, getApps, initializeApp } = require('firebase-admin/app');
const { getAuth } = require('firebase-admin/auth');
const { getFirestore, Timestamp } = require('firebase-admin/firestore');

let cachedApp = null;

function resolveCredential() {
  const rawJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
  if (rawJson) {
    const parsed = JSON.parse(rawJson);
    if (typeof parsed.private_key === 'string') {
      parsed.private_key = parsed.private_key.replace(/\\n/g, '\n');
    }
    return { credential: cert(parsed), projectId: parsed.project_id || process.env.FIREBASE_PROJECT_ID };
  }

  const projectId = process.env.FIREBASE_PROJECT_ID?.trim();
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL?.trim();
  const privateKey = process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n');
  if (projectId && clientEmail && privateKey) {
    return {
      credential: cert({ projectId, clientEmail, privateKey }),
      projectId,
    };
  }

  return {
    credential: applicationDefault(),
    projectId: projectId || process.env.GOOGLE_CLOUD_PROJECT || undefined,
  };
}

function getFirebaseAdmin() {
  if (!cachedApp) {
    const existing = getApps();
    if (existing.length > 0) {
      cachedApp = existing[0];
    } else {
      const { credential, projectId } = resolveCredential();
      cachedApp = initializeApp({
        credential,
        ...(projectId ? { projectId } : {}),
      });
    }
  }

  return {
    app: cachedApp,
    auth: getAuth(cachedApp),
    db: getFirestore(cachedApp),
    Timestamp,
  };
}

module.exports = {
  getFirebaseAdmin,
  Timestamp,
};
