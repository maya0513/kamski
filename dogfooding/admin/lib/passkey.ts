import { apiClient } from "./api.ts";

export function passkeySupported(): boolean {
  return window.PublicKeyCredential !== undefined && navigator.credentials !== undefined;
}

export function base64UrlToBytes(value: string): Uint8Array {
  const padded = value.replaceAll("-", "+").replaceAll("_", "/"),
    binary = atob(padded.padEnd(Math.ceil(padded.length / 4) * 4, "=")),
    bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.codePointAt(index) as number;
  }
  return bytes;
}

export function bytesToBase64Url(buffer: ArrayBuffer): string {
  const view = new Uint8Array(buffer);
  let binary = "";
  for (const byte of view) {
    binary += String.fromCodePoint(byte);
  }
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

function descriptors(
  credentials: readonly { id: string; type: "public-key" }[],
): PublicKeyCredentialDescriptor[] {
  return credentials.map((credential) => ({
    id: base64UrlToBytes(credential.id) as BufferSource,
    type: credential.type,
  }));
}

export async function signInWithPasskey(): Promise<void> {
  const { body: options } = await apiClient().request("POST /api/auth/passkey/authenticate/options", {
      body: {},
    }),
    credential = (await navigator.credentials.get({
      publicKey: {
        allowCredentials: descriptors(options.allowCredentials),
        challenge: base64UrlToBytes(options.challenge) as BufferSource,
        rpId: options.rpId,
        timeout: options.timeout,
        userVerification: options.userVerification,
      },
    })) as PublicKeyCredential | null;
  if (credential === null) {
    throw new Error("passkey sign-in was cancelled");
  }
  const response = credential.response as AuthenticatorAssertionResponse;
  await apiClient().request("POST /api/auth/passkey/authenticate/verify", {
    body: {
      challenge: options.challenge,
      id: credential.id,
      response: {
        authenticatorData: bytesToBase64Url(response.authenticatorData),
        clientDataJSON: bytesToBase64Url(response.clientDataJSON),
        signature: bytesToBase64Url(response.signature),
        userHandle: response.userHandle === null ? null : bytesToBase64Url(response.userHandle),
      },
    },
  });
}

export async function registerPasskey(): Promise<void> {
  const { body: options } = await apiClient().request("POST /api/auth/passkey/register/options"),
    credential = (await navigator.credentials.create({
      publicKey: {
        attestation: options.attestation,
        authenticatorSelection: options.authenticatorSelection,
        challenge: base64UrlToBytes(options.challenge) as BufferSource,
        excludeCredentials: descriptors(options.excludeCredentials),
        pubKeyCredParams: options.pubKeyCredParams,
        rp: options.rp,
        timeout: options.timeout,
        user: {
          displayName: options.user.displayName,
          id: new TextEncoder().encode(options.user.id) as BufferSource,
          name: options.user.name,
        },
      },
    })) as PublicKeyCredential | null;
  if (credential === null) {
    throw new Error("passkey registration was cancelled");
  }
  const response = credential.response as AuthenticatorAttestationResponse;
  await apiClient().request("POST /api/auth/passkey/register/verify", {
    body: {
      challenge: options.challenge,
      id: credential.id,
      response: {
        attestationObject: bytesToBase64Url(response.attestationObject),
        clientDataJSON: bytesToBase64Url(response.clientDataJSON),
      },
    },
  });
}
