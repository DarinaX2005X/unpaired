// Hash the exact invitation string used by enter(), including its base64url encoding.
export async function invitationHash(token) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))
  return btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'')
}
