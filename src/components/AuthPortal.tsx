import { Eye, EyeOff, Gift, HelpCircle, Lock, Mail, User as UserIcon, X } from 'lucide-react';
import { motion } from 'motion/react';
import { useState } from 'react';
import { User } from 'firebase/auth';
import { ADMIN_EMAIL, DEFAULT_LOGO_URL } from '../firebase';
import {
  DEFAULT_SUPPORT_EMAIL,
  formatAuthError,
  isAdminEmail,
  sendResetPassword,
  validatePromoCode,
} from '../services/agBattleService';
import { PublicSettings } from '../types/ag';
import { detectAndroidWebView, detectApkRuntimeMode } from '../utils/apkConnector';
import { isCapacitorNative } from '../utils/capacitorBridge';
import { GoogleSignInButton } from './GoogleSignInButton';

interface AuthPortalProps {
  pubSet: PublicSettings;
  fbUser: User | null;
  regBlocked: boolean;
  authError: string | null;
  busyAuth: boolean;
  loadingProfile: boolean;
  authMode: 'login' | 'register';
  setAuthMode: (mode: 'login' | 'register') => void;
  setAuthError: (err: string | null) => void;
  // Form values
  firstName: string;
  setFirstName: (v: string) => void;
  lastName: string;
  setLastName: (v: string) => void;
  mobile: string;
  setMobile: (v: string) => void;
  authEmail: string;
  setAuthEmail: (v: string) => void;
  authPass: string;
  setAuthPass: (v: string) => void;
  regRefCode: string;
  setRegRefCode: (v: string) => void;
  // Handlers
  onEmailLogin: (e: React.FormEvent) => void;
  onEmailRegister: (e: React.FormEvent) => void;
  onGoogleSignIn: () => void;
  onFacebookSignIn: () => void;
  onDiscordSignIn: () => void;
  onRetryProfile: () => void;
  onLogout: () => void;
  showToast: (msg: string) => void;
}

function detectSocialInAppBrowser(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  return /FBAN|FBAV|Instagram|Line\/|MicroMessenger|Telegram|WhatsApp/i.test(ua);
}

export function AuthPortal({
  pubSet,
  fbUser,
  regBlocked,
  authError,
  busyAuth,
  loadingProfile,
  authMode,
  setAuthMode,
  setAuthError,
  firstName,
  setFirstName,
  lastName,
  setLastName,
  mobile,
  setMobile,
  authEmail,
  setAuthEmail,
  authPass,
  setAuthPass,
  regRefCode,
  setRegRefCode,
  onEmailLogin,
  onEmailRegister,
  onGoogleSignIn,
  onFacebookSignIn,
  onDiscordSignIn,
  onRetryProfile,
  onLogout,
  showToast,
}: AuthPortalProps) {
  const [showPass, setShowPass] = useState(false);
  const [forgotOpen, setForgotOpen] = useState(false);
  const [resetEmail, setResetEmail] = useState('');
  const [resetBusy, setResetBusy] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [promoStatus, setPromoStatus] = useState<'idle' | 'checking' | 'valid' | 'invalid'>('idle');

  const logoSrc = pubSet.logoUrl || DEFAULT_LOGO_URL;
  const showReg = authMode === 'register' && pubSet.registration;

  const handleApplyPromoPreview = async () => {
    const clean = regRefCode.trim().toUpperCase();
    if (!clean) return showToast('Enter a promo or referral code first');
    setPromoStatus('checking');
    const res = await validatePromoCode(clean);
    setPromoStatus(res);
    if (res === 'valid') {
      showToast(`Code ${clean} applied! Bonus credited after signup.`);
    } else {
      showToast('Invalid or unknown promo code');
    }
  };

  const handleSendReset = async (e: React.FormEvent) => {
    e.preventDefault();
    const target = (resetEmail || authEmail).trim();
    if (!/^\S+@\S+\.\S+$/.test(target)) {
      return showToast('Enter a valid email address');
    }
    setResetBusy(true);
    try {
      await sendResetPassword(target);
      showToast(`Password reset email sent to ${target}`);
      setForgotOpen(false);
    } catch (err) {
      showToast(
        formatAuthError(err, {
          isAdminContext: isAdminEmail(target),
          providerLabel: 'Password reset',
        })
      );
    } finally {
      setResetBusy(false);
    }
  };

  return (
    <div className="h-dvh w-full overflow-y-auto overflow-x-hidden ag-safe-top ag-safe-bottom bg-[#040917] text-[#f1f5f9] flex flex-col items-center justify-center px-4 py-8 relative">
      <div
        className="absolute inset-0 pointer-events-none"
        style={{
          background:
            'radial-gradient(circle at 50% 15%, rgba(30, 161, 255, 0.22) 0%, rgba(10, 24, 61, 0.35) 38%, rgba(4, 9, 23, 0.98) 78%)',
        }}
      />
      <motion.div
        initial={{ opacity: 0, y: 18 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.45, ease: 'easeOut' }}
        className="w-full max-w-[440px] relative z-10"
      >
        {/* Emblem Header */}
        <div className="flex flex-col items-center text-center mb-6">
          <motion.div
            initial={{ scale: 0.8, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            transition={{ type: 'spring', stiffness: 190, damping: 16 }}
            className="relative mb-4"
          >
            <div className="absolute -inset-2 rounded-3xl bg-sky-500/25 blur-lg animate-pulse pointer-events-none" />
            <div className="relative w-24 h-24 rounded-2xl bg-[#0b1633] border border-sky-400/50 p-1.5 shadow-[0_12px_36px_rgba(24,119,242,0.35)]">
              <img
                src={logoSrc}
                alt={`${pubSet.appName} logo`}
                className="w-full h-full rounded-xl object-cover"
                referrerPolicy="no-referrer"
              />
            </div>
          </motion.div>
          <h1 className="text-[28px] font-extrabold tracking-tight text-white">
            {fbUser ? 'Entering Arena' : showReg ? 'Create Account' : 'Welcome Back'}
          </h1>
          <p className="text-sm text-[#94a3b8] mt-1">
            {fbUser
              ? `Connecting your account to ${pubSet.appName}`
              : showReg
              ? 'Sign up to start your gaming journey'
              : 'Login to continue your gaming journey'}
          </p>
        </div>

        {pubSet.announcement ? (
          <div className="mb-4 rounded-xl border border-[#22345c] bg-[#0e1936] px-4 py-3 text-xs text-sky-200">
            {pubSet.announcement}
          </div>
        ) : null}

        {!fbUser && detectSocialInAppBrowser() && typeof window !== 'undefined' ? (
          <div className="mb-4 rounded-xl border border-amber-500/40 bg-amber-950/50 px-4 py-3 text-xs text-amber-100 space-y-2">
            <p>
              In-app browsers (WhatsApp, Instagram, Facebook, Telegram) often block Google login popups. Open this link in Chrome or Safari for instant login.
            </p>
            <a
              href={window.location.href}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center justify-center rounded-lg bg-amber-500 hover:bg-amber-400 px-3 py-1.5 text-[11px] font-bold text-slate-950 transition-colors"
            >
              Open in Chrome / Browser
            </a>
          </div>
        ) : !fbUser &&
          (detectAndroidWebView() || isCapacitorNative()) &&
          detectApkRuntimeMode() !== 'twa' &&
          typeof window !== 'undefined' &&
          (authError?.toLowerCase().includes('webview') ||
            authError?.toLowerCase().includes('disallowed_useragent') ||
            isCapacitorNative() ||
            Boolean(window.Android?.openExternalUrl || window.ApkConnector?.openExternalUrl)) ? (
          <div className="mb-4 rounded-xl border border-sky-500/40 bg-sky-950/50 px-4 py-3 text-xs text-sky-100 space-y-2">
            <p>
              {isCapacitorNative()
                ? 'Google login opens secure Chrome verification and returns automatically into AG BATTLE.'
                : 'Running inside an embedded Android WebView. Use Email & Password below, or continue in Chrome if Google Sign-In prompts a WebView restriction.'}
            </p>
            {isCapacitorNative() ||
            window.Android?.openExternalUrl ||
            window.ApkConnector?.openExternalUrl ? (
              <button
                type="button"
                onClick={() => {
                  if (isCapacitorNative()) {
                    onGoogleSignIn();
                    return;
                  }
                  const opener =
                    window.Android?.openExternalUrl || window.ApkConnector?.openExternalUrl;
                  opener?.(window.location.href);
                }}
                className="inline-flex items-center justify-center rounded-lg bg-sky-400 hover:bg-sky-300 px-3 py-1.5 text-[11px] font-bold text-slate-950 transition-colors"
              >
                Continue Sign-In in Chrome
              </button>
            ) : null}
          </div>
        ) : null}

        {regBlocked ? (
          <div className="rounded-2xl border border-[#1d2d53] bg-[#0b142b] p-5 space-y-3">
            <h2 className="text-base font-bold text-white">Registration Closed</h2>
            <p className="text-xs text-red-400">
              New player registrations are currently closed by the administrator.
            </p>
            <button
              type="button"
              onClick={onLogout}
              className="w-full h-11 rounded-xl border border-[#243966] bg-[#101c3b] text-sm font-semibold text-white"
            >
              Try another account
            </button>
          </div>
        ) : fbUser ? (
          <div className="rounded-2xl border border-[#1d2d53] bg-[#0b142b] p-5 space-y-3">
            <h2 className="text-base font-bold text-white">Could not enter arena</h2>
            <p className="text-xs text-red-400">
              {authError || 'Could not load your player profile. Please retry.'}
            </p>
            <button
              type="button"
              onClick={onRetryProfile}
              disabled={busyAuth || loadingProfile}
              className="w-full h-12 rounded-xl bg-[#1a91ff] hover:bg-[#0d82f0] text-sm font-bold text-white transition-colors"
            >
              {loadingProfile ? 'Retrying...' : 'Retry Entering App'}
            </button>
            <button
              type="button"
              onClick={onLogout}
              className="w-full h-11 rounded-xl border border-[#243966] bg-[#101c3b] text-sm font-semibold text-slate-200"
            >
              Logout &amp; Switch Account
            </button>
          </div>
        ) : (
          <div>
            {/* Segmented Login / Register Switch */}
            <div className="grid grid-cols-2 p-1 rounded-2xl bg-[#112042] border border-[#1b3161] mb-6">
              <button
                type="button"
                onClick={() => {
                  setAuthError(null);
                  setAuthMode('login');
                }}
                className={`h-11 rounded-xl text-sm font-bold transition-all ${
                  !showReg
                    ? 'bg-[#1ea1ff] text-white shadow-[0_6px_18px_rgba(30,161,255,0.35)]'
                    : 'text-[#9cb3db] hover:text-white'
                }`}
              >
                Login
              </button>
              {pubSet.registration ? (
                <button
                  type="button"
                  onClick={() => {
                    setAuthError(null);
                    setAuthMode('register');
                  }}
                  className={`h-11 rounded-xl text-sm font-bold transition-all ${
                    showReg
                      ? 'bg-[#1ea1ff] text-white shadow-[0_6px_18px_rgba(30,161,255,0.35)]'
                      : 'text-[#9cb3db] hover:text-white'
                  }`}
                >
                  Register
                </button>
              ) : (
                <div className="h-11 flex items-center justify-center text-xs text-slate-500">
                  Reg Closed
                </div>
              )}
            </div>

            {authError ? (
              <div className="mb-4 rounded-xl border border-red-800/70 bg-red-950/60 px-3.5 py-3 text-xs text-red-100 space-y-2.5">
                <p className="leading-relaxed">{authError}</p>
                <div className="flex flex-col gap-2">
                  {typeof window !== 'undefined' &&
                  (authError.toLowerCase().includes('popup') ||
                    authError.toLowerCase().includes('domain') ||
                    authError.toLowerCase().includes('frame') ||
                    authError.toLowerCase().includes('browser')) ? (
                    <a
                      href={window.location.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="w-full h-10 inline-flex items-center justify-center rounded-xl bg-[#1ea1ff] hover:bg-[#0d82f0] px-3 text-xs font-bold text-white transition-colors"
                    >
                      Open App in New Browser Tab
                    </a>
                  ) : null}
                  {pubSet.google !== false &&
                  (authError.toLowerCase().includes('not enabled') ||
                    authError.toLowerCase().includes('unavailable') ||
                    authError.toLowerCase().includes('disabled') ||
                    authError.toLowerCase().includes('not configured') ||
                    authError.toLowerCase().includes('another sign-in') ||
                    authError.toLowerCase().includes('oidc') ||
                    authError.toLowerCase().includes('discord') ||
                    authError.toLowerCase().includes('google')) ? (
                    <button
                      type="button"
                      disabled={busyAuth}
                      onClick={onGoogleSignIn}
                      className="w-full h-10 inline-flex items-center justify-center rounded-xl bg-white hover:bg-slate-100 px-3 text-xs font-extrabold text-slate-900 shadow-sm transition-colors disabled:opacity-60"
                    >
                      {busyAuth ? 'Connecting to Google...' : 'Continue with Google (Instant Login)'}
                    </button>
                  ) : null}
                </div>
              </div>
            ) : null}

            {/* Primary Official Google Account Sign-In */}
            {pubSet.google !== false ? (
              <div className="mb-5 space-y-2">
                <p className="text-[11px] font-bold text-center text-[#38bdf8] tracking-widest uppercase">
                  Recommended · Instant 1-Tap Login
                </p>
                <GoogleSignInButton
                  label={showReg ? 'Sign up with Google' : 'Sign in with Google'}
                  loading={busyAuth}
                  onClick={onGoogleSignIn}
                />
                <p className="text-[11px] text-center text-[#94a3b8]">
                  Instant arena access with your Gmail / Google account — no password needed
                </p>
              </div>
            ) : null}

            <div className="flex items-center gap-3 mb-5">
              <div className="h-px flex-1 bg-[#1b2d56]" />
              <span className="text-[11px] font-bold text-[#94a3b8] tracking-widest uppercase">
                {pubSet.google !== false ? 'Or email & password' : 'Sign in with email'}
              </span>
              <div className="h-px flex-1 bg-[#1b2d56]" />
            </div>

            {/* Form */}
            <form onSubmit={showReg ? onEmailRegister : onEmailLogin} className="space-y-3.5">
              {showReg ? (
                <>
                  <div className="relative flex items-center rounded-xl border border-[#20396e] bg-[#0b1630] px-3.5 h-13 focus-within:border-[#1ea1ff]">
                    <UserIcon className="w-4 h-4 text-[#4b83d8] shrink-0 mr-3" aria-hidden="true" />
                    <input
                      type="text"
                      placeholder="First Name"
                      value={firstName}
                      onChange={(e) => setFirstName(e.target.value)}
                      className="w-full bg-transparent text-sm text-white placeholder-[#7c8eb2] outline-none"
                    />
                  </div>
                  <div className="relative flex items-center rounded-xl border border-[#20396e] bg-[#0b1630] px-3.5 h-13 focus-within:border-[#1ea1ff]">
                    <UserIcon className="w-4 h-4 text-[#4b83d8] shrink-0 mr-3" aria-hidden="true" />
                    <input
                      type="text"
                      placeholder="Last Name"
                      value={lastName}
                      onChange={(e) => setLastName(e.target.value)}
                      className="w-full bg-transparent text-sm text-white placeholder-[#7c8eb2] outline-none"
                    />
                  </div>
                  <div className="relative flex items-center rounded-xl border border-[#20396e] bg-[#0b1630] px-3.5 h-13 focus-within:border-[#1ea1ff]">
                    <span className="text-sm font-bold text-[#1ea1ff] mr-2.5 shrink-0">+91</span>
                    <input
                      type="tel"
                      inputMode="numeric"
                      placeholder="Phone Number"
                      value={mobile}
                      onChange={(e) => setMobile(e.target.value)}
                      className="w-full bg-transparent text-sm text-white placeholder-[#7c8eb2] outline-none font-mono"
                    />
                  </div>
                </>
              ) : null}

              <div className="relative flex items-center rounded-xl border border-[#20396e] bg-[#0b1630] px-3.5 h-13 focus-within:border-[#1ea1ff]">
                <Mail className="w-4 h-4 text-[#7c8eb2] shrink-0 mr-3" aria-hidden="true" />
                <input
                  type="email"
                  placeholder={showReg ? 'Email Address' : 'Email Address'}
                  value={authEmail}
                  onChange={(e) => setAuthEmail(e.target.value)}
                  className="w-full bg-transparent text-sm text-white placeholder-[#7c8eb2] outline-none"
                />
              </div>

              <div className="relative flex items-center rounded-xl border border-[#20396e] bg-[#0b1630] px-3.5 h-13 focus-within:border-[#1ea1ff]">
                <Lock className="w-4 h-4 text-[#d6a336] shrink-0 mr-3" aria-hidden="true" />
                <input
                  type={showPass ? 'text' : 'password'}
                  placeholder="Password"
                  value={authPass}
                  onChange={(e) => setAuthPass(e.target.value)}
                  className="w-full bg-transparent text-sm text-white placeholder-[#7c8eb2] outline-none pr-2"
                />
                <button
                  type="button"
                  onClick={() => setShowPass((v) => !v)}
                  className="text-xs font-extrabold tracking-wide text-[#1ea1ff] hover:text-sky-300 shrink-0 px-1.5 py-1"
                >
                  {showPass ? 'HIDE' : 'SHOW'}
                </button>
              </div>

              {showReg ? (
                <div>
                  <div className="relative flex items-center rounded-xl border border-[#20396e] bg-[#0b1630] pl-3.5 pr-1.5 h-13 focus-within:border-[#1ea1ff]">
                    <Gift className="w-4 h-4 text-[#ef4444] shrink-0 mr-3" aria-hidden="true" />
                    <input
                      type="text"
                      placeholder="Promo Code (Optional)"
                      value={regRefCode}
                      onChange={(e) => {
                        setRegRefCode(e.target.value.toUpperCase());
                        setPromoStatus('idle');
                      }}
                      className="w-full bg-transparent text-sm text-white placeholder-[#7c8eb2] outline-none font-mono uppercase"
                    />
                    <button
                      type="button"
                      onClick={handleApplyPromoPreview}
                      className="h-9 px-4 rounded-lg bg-[#1ea1ff] hover:bg-[#0d82f0] text-xs font-extrabold tracking-wide text-white shrink-0"
                    >
                      {promoStatus === 'checking' ? '...' : 'APPLY'}
                    </button>
                  </div>
                  {promoStatus === 'valid' ? (
                    <p className="text-[11px] text-emerald-400 mt-1">
                      Valid referral code! +{pubSet.refUser} bonus coins after email verification.
                    </p>
                  ) : promoStatus === 'invalid' ? (
                    <p className="text-[11px] text-amber-400 mt-1">
                      Promo code not found. You can still sign up without one.
                    </p>
                  ) : null}
                </div>
              ) : null}

              <div className="flex justify-end">
                {showReg ? (
                  <button
                    type="button"
                    onClick={() => setHelpOpen(true)}
                    className="text-xs font-semibold text-[#1ea1ff] hover:underline"
                  >
                    Need help?
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setResetEmail(authEmail);
                      setForgotOpen(true);
                    }}
                    className="text-xs font-semibold text-[#1ea1ff] hover:underline"
                  >
                    Forgot Password?
                  </button>
                )}
              </div>

              <button
                type="submit"
                disabled={busyAuth}
                className="w-full h-13 rounded-xl bg-[#1ea1ff] hover:bg-[#0d82f0] text-base font-bold text-white shadow-[0_10px_24px_rgba(30,161,255,0.3)] transition-all disabled:opacity-50"
              >
                {busyAuth ? 'Please wait...' : showReg ? 'Sign Up' : 'Login'}
              </button>
            </form>

            {/* Secondary Social Auth Divider & Buttons */}
            <div className="flex items-center gap-3 my-6">
              <div className="h-px flex-1 bg-[#1b2d56]" />
              <span className="text-xs font-bold text-[#94a3b8] tracking-widest">OTHER OPTIONS</span>
              <div className="h-px flex-1 bg-[#1b2d56]" />
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                disabled={busyAuth}
                onClick={onFacebookSignIn}
                className="h-11 rounded-xl border border-[#20396e] bg-[#0b1630] hover:bg-[#112042] text-xs font-bold text-white flex items-center justify-center gap-2 transition-colors"
              >
                <FacebookIcon />
                <span>Facebook</span>
              </button>
              <button
                type="button"
                disabled={busyAuth}
                onClick={onDiscordSignIn}
                className="h-11 rounded-xl border border-[#20396e] bg-[#0b1630] hover:bg-[#112042] text-xs font-bold text-white flex items-center justify-center gap-2 transition-colors"
              >
                <DiscordIcon />
                <span>Discord</span>
              </button>
            </div>

            {/* Bottom Prompt */}
            <p className="text-center text-sm text-[#cbd5e1] mt-6">
              {showReg ? (
                <>
                  Already have an account?{' '}
                  <button
                    type="button"
                    onClick={() => {
                      setAuthError(null);
                      setAuthMode('login');
                    }}
                    className="font-bold text-[#1ea1ff] hover:underline"
                  >
                    Login
                  </button>
                </>
              ) : (
                <>
                  Don&apos;t have an account?{' '}
                  {pubSet.registration ? (
                    <button
                      type="button"
                      onClick={() => {
                        setAuthError(null);
                        setAuthMode('register');
                      }}
                      className="font-bold text-[#1ea1ff] hover:underline"
                    >
                      Register
                    </button>
                  ) : (
                    <span className="text-slate-500">Closed</span>
                  )}
                </>
              )}
            </p>
          </div>
        )}

        <div className="mt-4 pt-3 border-t border-[#16264a]/70 flex flex-wrap items-center justify-center gap-x-3 gap-y-1.5 text-[11px] font-semibold text-[#8ca0c9]">
          <a
            href="/about-us"
            target="_blank"
            rel="noopener noreferrer"
            className="hover:text-[#38bdf8] underline-offset-2 hover:underline transition-colors"
          >
            About Us
          </a>
          <span className="text-[#2c4373]" aria-hidden="true">·</span>
          <a
            href="/privacy-policy"
            target="_blank"
            rel="noopener noreferrer"
            className="hover:text-[#38bdf8] underline-offset-2 hover:underline transition-colors"
          >
            Privacy Policy
          </a>
          <span className="text-[#2c4373]" aria-hidden="true">·</span>
          <a
            href="/terms-and-conditions"
            target="_blank"
            rel="noopener noreferrer"
            className="hover:text-[#38bdf8] underline-offset-2 hover:underline transition-colors"
          >
            Terms &amp; Conditions
          </a>
          <span className="text-[#2c4373]" aria-hidden="true">·</span>
          <a
            href="/faq"
            target="_blank"
            rel="noopener noreferrer"
            className="hover:text-[#38bdf8] underline-offset-2 hover:underline transition-colors"
          >
            FAQ
          </a>
          <span className="text-[#2c4373]" aria-hidden="true">·</span>
          <a
            href="/ag-battle-apk-download"
            className="hover:text-[#38bdf8] underline-offset-2 hover:underline transition-colors"
          >
            AG Battle APK Download
          </a>
        </div>
      </motion.div>

      {/* Forgot Password Modal */}
      {forgotOpen ? (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setForgotOpen(false);
          }}
        >
          <form
            onSubmit={handleSendReset}
            className="w-full max-w-sm rounded-2xl border border-[#20396e] bg-[#0b142b] p-5 space-y-3"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-white">Reset Password</h3>
              <button
                type="button"
                onClick={() => setForgotOpen(false)}
                className="w-9 h-9 rounded-lg flex items-center justify-center text-slate-400 hover:text-white"
                aria-label="Close modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-[#94a3b8]">
              Enter your registered email address and we will send a password reset link.
            </p>
            <input
              type="email"
              value={resetEmail}
              onChange={(e) => setResetEmail(e.target.value)}
              placeholder="player@gmail.com"
              className="w-full h-11 rounded-xl border border-[#20396e] bg-[#070d1d] px-3.5 text-sm text-white outline-none focus:border-[#1ea1ff]"
            />
            <button
              type="submit"
              disabled={resetBusy}
              className="w-full h-11 rounded-xl bg-[#1ea1ff] text-sm font-bold text-white"
            >
              {resetBusy ? 'Sending...' : 'Send Reset Link'}
            </button>
          </form>
        </div>
      ) : null}

      {/* Help Modal */}
      {helpOpen ? (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setHelpOpen(false);
          }}
        >
          <div className="w-full max-w-sm rounded-2xl border border-[#20396e] bg-[#0b142b] p-5 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <HelpCircle className="w-5 h-5 text-[#1ea1ff]" />
                <h3 className="text-base font-bold text-white">Registration Help</h3>
              </div>
              <button
                type="button"
                onClick={() => setHelpOpen(false)}
                className="w-9 h-9 rounded-lg flex items-center justify-center text-slate-400 hover:text-white"
                aria-label="Close help"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <ul className="text-xs text-[#cbd5e1] space-y-2 list-disc pl-4">
              <li>Use a real Gmail/email address so you can verify your account immediately.</li>
              <li>You can also sign up in 1 click using Google, Facebook, or Discord.</li>
              <li>
                Need support? Contact{' '}
                {!pubSet.supportEmail ||
                pubSet.supportEmail.trim().toLowerCase() === ADMIN_EMAIL
                  ? DEFAULT_SUPPORT_EMAIL
                  : pubSet.supportEmail}
                .
              </li>
              <li>
                Join updates:{' '}
                <a
                  href={pubSet.whatsappUrl || 'https://whatsapp.com/channel/0029VbEtqRbD8SE7GLwJf43m'}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-emerald-400 font-semibold underline"
                >
                  Follow 𝐀𝐆 𝐁𝐀𝐓𝐓𝐋𝐄 🇮🇳 on WhatsApp
                </a>
              </li>
            </ul>
            <button
              type="button"
              onClick={() => setHelpOpen(false)}
              className="w-full h-10 rounded-xl bg-[#1ea1ff] text-xs font-bold text-white"
            >
              Got it
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function FacebookIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="#1877F2" aria-hidden="true">
      <path d="M24 12.073C24 5.405 18.627 0 12 0S0 5.405 0 12.073C0 18.1 4.388 23.094 10.125 24v-8.437H7.078v-3.49h3.047V9.41c0-3.025 1.792-4.697 4.533-4.697 1.312 0 2.686.236 2.686.236v2.97h-1.514c-1.491 0-1.956.93-1.956 1.886v2.268h3.328l-.532 3.49h-2.796V24C19.612 23.094 24 18.1 24 12.073z" />
    </svg>
  );
}

function DiscordIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="#5865F2" aria-hidden="true">
      <path d="M20.317 4.37a19.791 19.791 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.864-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.736 19.736 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057a.082.082 0 0 0 .031.057 19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028c.462-.63.874-1.295 1.226-1.994.021-.041.001-.09-.041-.106a13.107 13.107 0 0 1-1.872-.892.077.077 0 0 1-.008-.128 10.2 10.2 0 0 0 .372-.292.074.074 0 0 1 .077-.01c3.928 1.793 8.18 1.793 12.061 0a.074.074 0 0 1 .078.01c.12.098.246.198.373.292a.077.077 0 0 1-.006.127 12.299 12.299 0 0 1-1.873.892.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.839 19.839 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.028zM8.02 15.33c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.956-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.956 2.418-2.157 2.418zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.946 2.418-2.157 2.418z" />
    </svg>
  );
}
