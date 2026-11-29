import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import { useAuth } from '@/hooks/useAuth';

interface LoginProps {
  onGuest: () => void;
}

const ERROR_MESSAGES: Record<string, string> = {
  access_denied: 'Acesso negado pelo usuário. Tente novamente.',
  redirect_uri_mismatch: 'URI de redirecionamento não autorizado no Google Cloud Console.',
  invalid_client: 'Client ID ou Client Secret inválido, incorreto ou de outro OAuth Client.',
  unauthorized_client: 'OAuth Client não autorizado para este tipo de login.',
  invalid_grant: 'Código de login expirado ou Secret/Callback não corresponde ao Client ID.',
  token_exchange_failed: 'Falha ao autenticar com o Google. Tente novamente.',
  session_save_failed: 'Erro ao salvar a sessão. Tente novamente.',
  server_error: 'Erro interno. Tente novamente.',
  missing_code: 'Código de autorização ausente. Tente novamente.',
};

export default function Login({ onGuest }: LoginProps) {
  const { t } = useTranslation();
  const { signInWithGoogle } = useAuth();
  const [authError, setAuthError] = useState<string | null>(null);
  const [signingIn, setSigningIn] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const err = params.get('auth_error');
    if (err) {
      setAuthError(err);
      window.history.replaceState({}, '', window.location.pathname);
    }
  }, []);

  const handleGoogleSignIn = async () => {
    if (signingIn) return;
    setSigningIn(true);
    setAuthError(null);
    const { error } = await signInWithGoogle();
    if (error) setAuthError(error.message);
    setSigningIn(false);
  };

  return (
    <div className="flex flex-col items-center justify-center min-h-screen p-4">
      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        className="w-full max-w-sm flex flex-col items-center gap-6 text-center"
      >
        <div className="space-y-2">
          <div className="w-20 h-20 mx-auto rounded-card gradient-primary flex items-center justify-center shadow-soft">
            <img src="/images/logo.png" alt="PlanLizz" className="w-12 h-12 object-contain" />
          </div>
          <h1 className="text-display text-3xl mt-4">PlanLizz</h1>
          <p className="text-sm text-muted-foreground">{t('login.subtitle', 'Organize your daily routines')}</p>
        </div>

        {authError && (
          <motion.div
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            className="w-full px-4 py-3 rounded-card bg-red-50 border border-red-200 text-left space-y-2"
          >
            <p className="text-sm font-medium text-red-700">Erro ao entrar com Google</p>
            <p className="text-xs text-red-600">
              {ERROR_MESSAGES[authError] ?? 'Não foi possível entrar com o Google. Verifique sua conexão e tente novamente.'}
            </p>
          </motion.div>
        )}

        <div className="space-y-3 w-full">
          <button
            onClick={handleGoogleSignIn}
            disabled={signingIn}
            className="w-full flex items-center justify-center rounded-card shadow-soft transition-opacity font-medium disabled:opacity-60"
            style={{ background: '#FFFFFF', border: '1px solid #747775', color: '#1F1F1F', padding: '12px', fontSize: '14px', lineHeight: '20px' }}
          >
            <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" style={{ marginRight: '10px' }}>
              <path fill="#4285F4" d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z" />
              <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z" />
              <path fill="#FBBC05" d="M5.27 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.98-3.09z" />
              <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z" />
            </svg>
            {signingIn ? t('login.signingIn', 'Aguarde...') : t('login.google', 'Continue with Google')}
          </button>

          <div className="relative">
            <div className="absolute inset-0 flex items-center">
              <div className="w-full border-t border-border" />
            </div>
            <div className="relative flex justify-center text-xs">
              <span className="bg-background px-3 text-muted-foreground">{t('login.or', 'or')}</span>
            </div>
          </div>

          <button
            onClick={onGuest}
            className="w-full px-4 py-3.5 rounded-card text-sm font-medium text-muted-foreground hover:bg-muted/50 transition-colors"
          >
            {t('login.guest', 'Continue without an account')}
          </button>
        </div>
      </motion.div>
    </div>
  );
}
