type AuthMode = 'login' | 'register' | 'verify' | 'forgot' | 'reset' | 'change';
export type FormField = 'email' | 'password' | 'current-password' | 'email-code' | 'activation-code';

/** Map only actionable, field-specific service failures. Network/account failures stay at form level. */
export function formFieldForError(form: 'auth' | 'activation', mode: AuthMode | null, code: unknown): FormField | null {
  if (form === 'activation') return ['ACTIVATION_CODE_UNAVAILABLE', 'INVALID_ACTIVATION_CODE'].includes(String(code)) ? 'activation-code' : null;
  if (!mode) return null;
  if (['AUTH_EMAIL_INVALID','AUTH_EMAIL_EXISTS','AUTH_EMAIL_UNVERIFIED','AUTH_USER_NOT_FOUND','EMAIL_ALREADY_SIGNED_IN'].includes(String(code)))
    return ['login', 'register', 'forgot'].includes(mode) ? 'email' : null;
  if (code === 'INVALID_CREDENTIALS') return mode === 'change' ? 'current-password' : mode === 'login' ? 'password' : null;
  if (['AUTH_PASSWORD_WEAK','PASSWORD_INVALID'].includes(String(code))) return ['login','register','change','reset'].includes(mode) ? 'password' : null;
  if (['AUTH_CODE_INVALID','AUTH_CODE_EXPIRED','AUTH_CODE_REJECTED','VERIFICATION_REQUIRED'].includes(String(code)))
    return ['verify','reset','change'].includes(mode) ? 'email-code' : null;
  return null;
}
