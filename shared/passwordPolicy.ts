export const MIN_PASSWORD_LENGTH = 8;

export function isPasswordLongEnough(password: string): boolean {
  return typeof password === "string" && password.length >= MIN_PASSWORD_LENGTH;
}

export function passwordTooShortMessage(): string {
  return `A senha deve ter ao menos ${MIN_PASSWORD_LENGTH} caracteres.`;
}
