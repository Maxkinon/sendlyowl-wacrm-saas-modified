'use client';

import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Loader2, ExternalLink, AlertTriangle } from 'lucide-react';
import { useTranslations } from 'next-intl';

type ConnectionMode = 'standard' | 'coexistence';

interface EmbeddedSignupButtonProps {
  mode: ConnectionMode;
  onSuccess: (credentials: {
    phoneNumberId: string;
    wabaId: string;
    accessToken: string;
  }) => void;
  canEdit: boolean;
}

export function EmbeddedSignupButton({
  mode,
  onSuccess,
  canEdit,
}: EmbeddedSignupButtonProps) {
  const t = useTranslations('Settings.whatsapp');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [sdkReady, setSdkReady] = useState(false);
  const sessionRef = useRef<{ phoneNumberId?: string; wabaId?: string }>({});
  const appId = process.env.NEXT_PUBLIC_FACEBOOK_APP_ID;
  const configId = process.env.NEXT_PUBLIC_FACEBOOK_CONFIG_ID;
  const apiVersion = process.env.NEXT_PUBLIC_FACEBOOK_API_VERSION || 'v21.0';

  // Load and initialise the Facebook SDK once.
  useEffect(() => {
    if (!appId) return;
    const init = () => {
      window.FB?.init({ appId, autoLogAppEvents: true, xfbml: false, version: apiVersion });
      setSdkReady(true);
    };
    if (window.FB) {
      init();
      return;
    }
    window.fbAsyncInit = init;
    if (!document.getElementById('facebook-jssdk')) {
      const script = document.createElement('script');
      script.id = 'facebook-jssdk';
      script.src = 'https://connect.facebook.net/en_US/sdk.js';
      script.async = true;
      script.defer = true;
      document.body.appendChild(script);
    }
  }, [appId, apiVersion]);

  // Embedded Signup reports the chosen WABA / phone number via postMessage.
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== 'https://www.facebook.com' && event.origin !== 'https://web.facebook.com') return;
      try {
        const data = typeof event.data === 'string' ? JSON.parse(event.data) : event.data;
        if (data?.type === 'WA_EMBEDDED_SIGNUP' && data.data) {
          sessionRef.current = {
            phoneNumberId: data.data.phone_number_id,
            wabaId: data.data.waba_id,
          };
        }
      } catch {
        // not a JSON message
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  const handleEmbeddedSignup = async () => {
    setLoading(true);
    setError(null);
    sessionRef.current = {};
    try {
      if (!appId || !configId) {
        throw new Error(
          'Embedded Signup is not configured. Set NEXT_PUBLIC_FACEBOOK_APP_ID and NEXT_PUBLIC_FACEBOOK_CONFIG_ID.'
        );
      }
      if (!window.FB || !sdkReady) {
        throw new Error(t('fbSdkNotLoaded'));
      }
      const extras: Record<string, unknown> = { setup: {}, sessionInfoVersion: '3' };
      if (mode === 'coexistence') {
        extras.featureType = 'whatsapp_business_app_onboarding';
      }
      window.FB.login(
        (response) => {
          const code = response.authResponse?.code;
          if (response.status === 'connected' && code) {
            // The WA_EMBEDDED_SIGNUP message can arrive just after the callback.
            setTimeout(() => handleEmbeddedSignupCallback(code), 500);
          } else {
            setError(t('embeddedSignupCancelled'));
            setLoading(false);
          }
        },
        {
          config_id: configId,
          response_type: 'code',
          override_default_response_type: true,
          extras,
        }
      );
    } catch (err) {
      console.error('Embedded Signup error:', err);
      setError(err instanceof Error ? err.message : t('embeddedSignupFailed'));
      setLoading(false);
    }
  };

  const handleEmbeddedSignupCallback = async (code: string) => {
    try {
      // Call backend API to complete the embedded signup flow
      const res = await fetch('/api/whatsapp/embedded-signup/complete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code,
          mode,
          phone_number_id: sessionRef.current.phoneNumberId,
          waba_id: sessionRef.current.wabaId,
        }),
      });

      const data = await res.json();

      if (!res.ok) {
        throw new Error(data.error || t('embeddedSignupFailed'));
      }

      // Success! Pass credentials back to parent
      onSuccess({
        phoneNumberId: data.phone_number_id,
        wabaId: data.waba_id,
        accessToken: data.access_token,
      });
    } catch (err) {
      console.error('Embedded Signup callback error:', err);
      setError(err instanceof Error ? err.message : t('embeddedSignupFailed'));
    } finally {
      setLoading(false);
    }
  };

  // Embedded Signup isn't configured on this platform: show the manual form only.
  if (!appId || !configId) {
    return (
      <Alert className="bg-amber-950/40 border-amber-600/40">
        <AlertTriangle className="size-4 text-amber-600 dark:text-amber-400" />
        <AlertDescription className="text-xs">{t('embeddedNotConfigured')}</AlertDescription>
      </Alert>
    );
  }

  return (
    <div className="space-y-4 p-4 rounded-lg border border-primary/20 bg-primary/5">
      <div className="space-y-2">
        <h4 className="text-sm font-semibold flex items-center gap-2">
          <ExternalLink className="size-4" />
          {t('embeddedSignupTitle')}
        </h4>
        <p className="text-xs text-muted-foreground">
          {mode === 'coexistence'
            ? t('embeddedSignupCoexistenceDesc')
            : t('embeddedSignupDesc')}
        </p>
        {mode === 'coexistence' && (
          <Alert className="bg-amber-950/40 border-amber-600/40 mt-2">
            <AlertTriangle className="size-4 text-amber-600 dark:text-amber-400" />
            <AlertDescription className="text-xs text-amber-100/80">
              {t('coexistenceRequirements')}
            </AlertDescription>
          </Alert>
        )}
      </div>

      <Button
        onClick={handleEmbeddedSignup}
        disabled={loading || !canEdit}
        variant="outline"
        size="sm"
        className="w-full border-primary text-primary hover:bg-primary/10"
      >
        {loading ? (
          <>
            <Loader2 className="size-4 animate-spin" />
            {t('embeddedSignupLoading')}
          </>
        ) : (
          t('embeddedSignupButton')
        )}
      </Button>

      {error && (
        <Alert className="bg-red-950/30 border-red-700/50">
          <AlertDescription className="text-xs text-red-100/80">
            {error}
          </AlertDescription>
        </Alert>
      )}

      <div className="border-t border-border pt-3">
        <p className="text-xs text-muted-foreground text-center">
          {t('embeddedSignupOrManual')}
        </p>
      </div>
    </div>
  );
}

// Extend Window interface for FB SDK
declare global {
  interface Window {
    fbAsyncInit?: () => void;
    FB?: {
      init: (options: Record<string, unknown>) => void;
      login: (
        callback: (response: {
          status: string;
          authResponse?: { code?: string; accessToken?: string; userID?: string };
        }) => void,
        options?: Record<string, unknown>
      ) => void;
    };
  }
}
