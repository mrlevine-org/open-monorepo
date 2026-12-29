// Artifacts tokens look like `<secret>?expires=<unix seconds>`; git's Basic auth takes only the secret.
export function gitPassword(token: string): string {
  return token.split("?expires=")[0];
}
