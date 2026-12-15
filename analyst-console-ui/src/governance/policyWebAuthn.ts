type JsonRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function decodeBase64Url(value: string): ArrayBuffer {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/");
  const bytes = atob(padded.padEnd(Math.ceil(padded.length / 4) * 4, "="));
  return Uint8Array.from(bytes, (character) => character.charCodeAt(0)).buffer as ArrayBuffer;
}

function encodeBase64Url(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let text = "";
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function publicKeyOptions(optionsJson: string): JsonRecord {
  const parsed: unknown = JSON.parse(optionsJson);
  if (!isRecord(parsed) || !isRecord(parsed.publicKey)) {
    throw new Error("The WebAuthn challenge is invalid.");
  }
  return parsed.publicKey;
}

function creationOptions(optionsJson: string): PublicKeyCredentialCreationOptions {
  const publicKey = publicKeyOptions(optionsJson);
  const user = publicKey.user;
  if (typeof publicKey.challenge !== "string" || !isRecord(user) || typeof user.id !== "string") {
    throw new Error("The WebAuthn registration challenge is invalid.");
  }
  const descriptors = publicKey.excludeCredentials;
  if (descriptors !== undefined && (!Array.isArray(descriptors) || descriptors.some((item) =>
    !isRecord(item) || typeof item.id !== "string"))) {
    throw new Error("The WebAuthn registration credentials are invalid.");
  }
  return {
    ...publicKey,
    challenge: decodeBase64Url(publicKey.challenge),
    user: { ...user, id: decodeBase64Url(user.id) },
    ...(Array.isArray(descriptors) ? {
      excludeCredentials: descriptors.map((item) => ({
        ...(item as JsonRecord), id: decodeBase64Url((item as JsonRecord).id as string)
      }))
    } : {})
  } as PublicKeyCredentialCreationOptions;
}

function requestOptions(optionsJson: string): PublicKeyCredentialRequestOptions {
  const publicKey = publicKeyOptions(optionsJson);
  if (typeof publicKey.challenge !== "string") {
    throw new Error("The WebAuthn assertion challenge is invalid.");
  }
  const descriptors = publicKey.allowCredentials;
  if (descriptors !== undefined && (!Array.isArray(descriptors) || descriptors.some((item) =>
    !isRecord(item) || typeof item.id !== "string"))) {
    throw new Error("The WebAuthn assertion credentials are invalid.");
  }
  return {
    ...publicKey,
    challenge: decodeBase64Url(publicKey.challenge),
    ...(Array.isArray(descriptors) ? {
      allowCredentials: descriptors.map((item) => ({
        ...(item as JsonRecord), id: decodeBase64Url((item as JsonRecord).id as string)
      }))
    } : {})
  } as PublicKeyCredentialRequestOptions;
}

function credentialJson(credential: PublicKeyCredential, fields: readonly string[]): string {
  const response = credential.response as unknown as JsonRecord;
  return JSON.stringify({
    id: credential.id,
    rawId: encodeBase64Url(credential.rawId),
    type: credential.type,
    authenticatorAttachment: credential.authenticatorAttachment || undefined,
    clientExtensionResults: credential.getClientExtensionResults(),
    response: Object.fromEntries(fields.map((field) => {
      const value = response[field];
      return [field, value instanceof ArrayBuffer ? encodeBase64Url(value) : null];
    }))
  });
}

function publicKeyCredential(credential: Credential | null, operation: string): PublicKeyCredential {
  if (!credential || credential.type !== "public-key") {
    throw new Error(`WebAuthn ${operation} was cancelled or returned no public-key credential.`);
  }
  return credential as PublicKeyCredential;
}

export async function confirmPolicyAssertion(optionsJson: string, signal?: AbortSignal): Promise<string> {
  if (!navigator.credentials?.get) throw new Error("WebAuthn is unavailable in this browser.");
  const credential = await navigator.credentials.get({
    publicKey: requestOptions(optionsJson),
    ...(signal && { signal })
  });
  return credentialJson(publicKeyCredential(credential, "confirmation"), [
    "authenticatorData", "clientDataJSON", "signature", "userHandle"
  ]);
}

export async function registerPolicyCredential(optionsJson: string): Promise<string> {
  if (!navigator.credentials?.create) throw new Error("WebAuthn is unavailable in this browser.");
  const credential = await navigator.credentials.create({ publicKey: creationOptions(optionsJson) });
  return credentialJson(publicKeyCredential(credential, "registration"), ["attestationObject", "clientDataJSON"]);
}
