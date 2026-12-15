import loginLogo from '@renderer/assets/logos/brand/app.png';
import { Button, Input } from '@arco-design/web-react';
import { Lock, User } from '@icon-park/react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ipcBridge } from '@/common';
import { changeLanguage } from '@/renderer/services/i18n';
import { isWebAuthMode } from '@/renderer/services/account/webAuth';
import { fetchAipaaSUser, loginWithAipaaS } from '@/renderer/services/account/aipaasWebAuth';
import { writeExternalAuth } from '@/renderer/services/account/accountStorageKeys';
import { useNavigate } from 'react-router-dom';
import AppLoader from '@renderer/components/layout/AppLoader';
import { useAuth } from '../../hooks/context/AuthContext';
import './LoginPage.css';

type MessageState = {
  type: 'error' | 'success';
  text: string;
};

const LoginPage: React.FC = () => {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const { status, refresh } = useAuth();

  const [message, setMessage] = useState<MessageState | null>(null);
  const [loading, setLoading] = useState(false);

  // web 模式（浏览器 / WebUI）：登录靠 AIPaaS 的账号密码表单，而不是外部
  // 登录——那条链路要 Electron 主进程打开系统浏览器并接深链回调，浏览器里
  // 没有协议处理器。
  const webMode = useMemo(() => isWebAuthMode(), []);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  const messageTimer = useRef<number | undefined>(undefined);

  useEffect(() => {
    document.body.classList.add('login-page-active');
    return () => {
      document.body.classList.remove('login-page-active');
      if (messageTimer.current) {
        window.clearTimeout(messageTimer.current);
      }
    };
  }, []);

  useEffect(() => {
    document.title = t('login.pageTitle');
  }, [t]);

  useEffect(() => {
    document.documentElement.lang = i18n.language;
  }, [i18n.language]);

  useEffect(() => {
    if (status === 'authenticated') {
      void navigate('/guid', { replace: true });
    }
  }, [navigate, status]);

  const clearMessageLater = useCallback(() => {
    if (messageTimer.current) {
      window.clearTimeout(messageTimer.current);
    }
    messageTimer.current = window.setTimeout(() => {
      setMessage(null);
    }, 5000);
  }, []);

  const showMessage = useCallback(
    (next: MessageState) => {
      setMessage(next);
      if (next.type === 'error') {
        clearMessageLater();
      }
    },
    [clearMessageLater]
  );

  const supportedLanguages = useMemo<{ code: string; label: string }[]>(
    () => [
      { code: 'zh-CN', label: '简体中文' },
      { code: 'zh-TW', label: '繁體中文' },
      { code: 'ja-JP', label: '日本語' },
      { code: 'ko-KR', label: '한국어' },
      { code: 'tr-TR', label: 'Türkçe' },
      { code: 'uk-UA', label: 'Українська' },
      { code: 'pt-BR', label: 'Português (BR)' },
      { code: 'de-DE', label: 'Deutsch' },
      { code: 'es-ES', label: 'Español' },
      { code: 'fa-IR', label: 'فارسی' },
      { code: 'en-US', label: 'English' },
    ],
    []
  );

  const handleLanguageChange = useCallback((event: React.ChangeEvent<HTMLSelectElement>) => {
    const nextLanguage = event.target.value;
    changeLanguage(nextLanguage).catch((error: Error) => {
      console.error('Failed to change language:', error);
    });
  }, []);

  // The deep-link callback is handled by AuthProvider — it is mounted for the
  // whole app lifetime, so a callback that arrives before this page has
  // finished loading is not lost, and this page does not have to claim it.
  //
  // This page must NOT subscribe to `externalLoginCompleted` itself: the
  // provider already applies the token (with a dedup so the same token is not
  // applied twice), and a second handler here would apply it again outside
  // that dedup — switching the account twice.
  //
  // Navigation to /guid is driven by the `status === 'authenticated'` effect
  // above once AuthContext flips its state.

  const handleStartExternalLogin = useCallback(async () => {
    setLoading(true);
    setMessage(null);
    try {
      const result = await ipcBridge.auth.startExternalLogin.invoke();
      if (!result.success) {
        showMessage({ type: 'error', text: result.message ?? t('login.errors.unknown') });
      }
      // On success, the system browser is now open and the user completes SSO
      // there. We stay in `loading` state — the spinner on the button keeps
      // spinning until either the deep-link callback arrives (→ navigate to
      // /guid via the authenticated effect) or the user comes back and
      // retries (errors show in `message`).
    } catch (error) {
      showMessage({ type: 'error', text: (error as Error).message ?? t('login.errors.unknown') });
    } finally {
      setLoading(false);
    }
  }, [showMessage, t]);

  /**
   * web 模式的登录：把账号密码交给 AIPaaS 换 JWT。
   *
   * 桌面端走深链（主进程打开系统浏览器），浏览器里没有协议处理器，所以网页端
   * 自己调 AIPaaS 的登录接口。登录态语义与桌面端一致：写 external_auth，再让
   * AuthContext 重读登录态——status 变成 authenticated 后，上面的 effect 自然
   * 把页面带到 /guid。
   */
  const handleAipaaSLogin = useCallback(async () => {
    if (!email || !password) {
      showMessage({ type: 'error', text: t('login.errors.empty') });
      return;
    }
    setLoading(true);
    setMessage(null);
    try {
      const result = await loginWithAipaaS(email, password);
      // 用 `=== false` 而不是 `!result.success`：本仓库的 tsconfig 没开
      // strictNullChecks，布尔字面量的真值收窄不会生效，相等判断才收窄得动。
      if (result.success === false) {
        showMessage({ type: 'error', text: t(`login.errors.${result.reason}`) });
        return;
      }
      const user = await fetchAipaaSUser(result.token);
      if (!user) {
        showMessage({ type: 'error', text: t('login.errors.serverError') });
        return;
      }
      // 先落登录态，再刷新登录态：refresh 后 AuthContext 读 external_auth
      // 判定已登录。异常原文只进日志，界面上给通用提示。
      writeExternalAuth({ token: result.token, userId: user.id, username: user.username });
      await refresh();
    } catch (error) {
      console.error('Failed to sign in:', error instanceof Error ? error.message : '');
      showMessage({ type: 'error', text: t('login.errors.unknown') });
    } finally {
      setLoading(false);
    }
  }, [email, password, refresh, showMessage, t]);

  if (status === 'checking') {
    return <AppLoader />;
  }

  return (
    <div className='login-page'>
      <div className='login-page__card'>
        <label className='login-page__lang-select-wrapper' htmlFor='lang-select'>
          <select
            id='lang-select'
            className='login-page__lang-select'
            value={i18n.language}
            onChange={handleLanguageChange}
          >
            {supportedLanguages.map((lang) => (
              <option key={lang.code} value={lang.code}>
                {lang.label}
              </option>
            ))}
          </select>
        </label>

        <div className='login-page__header'>
          <div className='login-page__logo'>
            <img src={loginLogo} alt={t('login.brand')} />
          </div>
          <h1 className='login-page__title'>{t('login.brand')}</h1>
          <p className='login-page__subtitle'>{t('login.subtitle')}</p>
        </div>

        <div className='login-page__external-section'>
          {webMode ? (
            <div className='login-page__form'>
              <div className='login-page__form-item'>
                <label className='login-page__label' htmlFor='login-email'>
                  {t('login.aipaas.email')}
                </label>
                <Input
                  id='login-email'
                  size='large'
                  allowClear
                  autoComplete='username'
                  prefix={<User theme='outline' size='16' fill='currentColor' />}
                  aria-label={t('login.aipaas.email')}
                  value={email}
                  onChange={(value) => setEmail(value)}
                />
              </div>
              <div className='login-page__form-item'>
                <label className='login-page__label' htmlFor='login-password'>
                  {t('login.aipaas.password')}
                </label>
                <Input.Password
                  id='login-password'
                  size='large'
                  autoComplete='current-password'
                  prefix={<Lock theme='outline' size='16' fill='currentColor' />}
                  aria-label={t('login.aipaas.password')}
                  value={password}
                  onChange={(value) => setPassword(value)}
                />
              </div>
              <Button type='primary' size='large' long loading={loading} onClick={() => void handleAipaaSLogin()}>
                {t('login.aipaas.submit')}
              </Button>
            </div>
          ) : (
            <button type='button' className='login-page__submit' disabled={loading} onClick={handleStartExternalLogin}>
              {loading && (
                <svg className='login-page__spinner' viewBox='0 0 24 24' width='18' height='18'>
                  <circle
                    cx='12'
                    cy='12'
                    r='10'
                    stroke='currentColor'
                    strokeWidth='3'
                    fill='none'
                    strokeDasharray='50'
                    strokeDashoffset='25'
                    strokeLinecap='round'
                  />
                </svg>
              )}
              <span>{loading ? t('login.submitting') : t('login.submit')}</span>
            </button>
          )}

          <div
            role='alert'
            aria-live='polite'
            className={`login-page__message ${message ? 'login-page__message--visible' : ''} ${message ? (message.type === 'success' ? 'login-page__message--success' : 'login-page__message--error') : ''}`}
            hidden={!message}
          >
            {message?.text}
          </div>
        </div>

        <div className='login-page__footer'>
          <div className='login-page__footer-content'>
            <span>{t('login.footerPrimary')}</span>
            <span className='login-page__footer-divider'>•</span>
            <span>{t('login.footerSecondary')}</span>
          </div>
        </div>
      </div>
    </div>
  );
};

export default LoginPage;
