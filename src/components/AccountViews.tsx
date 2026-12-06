import { User } from 'firebase/auth';
import {
  ArrowLeft,
  ArrowUpRight,
  BarChart3,
  Bell,
  Camera,
  ChevronRight,
  Clock,
  Copy,
  Crown,
  Eye,
  EyeOff,
  Flag,
  Gamepad2,
  Gift,
  Headphones,
  HelpCircle,
  ImagePlus,
  Info,
  Landmark,
  Lock,
  LogOut,
  Mail,
  MessageCircle,
  Phone,
  Play,
  PlusCircle,
  Shield,
  ShieldCheck,
  Trash2,
  Trophy,
  Upload,
  User as UserIcon,
  Wallet,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { DEFAULT_LOGO_URL } from '../firebase';
import { formatFirestoreTime, readCompressedImage } from '../utils/imageUtils';
import { AgCoinIcon } from './AgCoinIcon';
import { CameraConsentModal } from './CameraConsentModal';
import { GmailWorkspacePanel } from './GmailWorkspacePanel';
import { RedeemCodePhoto, UpiMethodPhoto } from './PaymentMethodArtwork';
import {
  AnnouncementsView,
  LeaderboardView,
  LegalDocumentView,
  ReferEarnView,
  SupportCenterView,
} from './PlayerInfoViews';
import { WithdrawalView } from './WithdrawalView';
import { PWAInstallButton } from './PWAInstallButton';
import {
  DEFAULT_SUPPORT_EMAIL,
  DEFAULT_WHATSAPP_CHANNEL_URL,
  applyReferralCode,
  changePlayerPassword,
  claimReferralBonus,
  deleteMyPlayerAccount,
  isAdminEmail,
  parseQuickTopupPresets,
  submitUtrPayment,
  updateFullUserProfile,
  updateImportanceNotice,
} from '../services/agBattleService';
import {
  AnnouncementItem,
  AppNotification,
  LeaderboardEntry,
  PaymentRequest,
  PaymentSettings,
  PublicSettings,
  ReferralClaim,
  RewardLog,
  SupportTicket,
  UserProfile,
  WithdrawalRequest,
} from '../types/ag';

export type AccountSubView =
  | 'menu'
  | 'edit_profile'
  | 'wallet'
  | 'withdrawal'
  | 'stats'
  | 'leaderboard'
  | 'refer'
  | 'gmail'
  | 'support'
  | 'announcements'
  | 'about'
  | 'faq'
  | 'privacy'
  | 'terms';

interface AccountViewsProps {
  fbUser: User;
  profile: UserProfile;
  pubSet: PublicSettings;
  paySet: PaymentSettings;
  myPayments: PaymentRequest[];
  myWithdrawals?: WithdrawalRequest[];
  rewardLogs?: RewardLog[];
  announcements?: AnnouncementItem[];
  notifications?: AppNotification[];
  mySupportTickets?: SupportTicket[];
  hasAnyRegistration?: boolean;
  canAccessAdmin?: boolean;
  pushPermission?: NotificationPermission | 'unsupported';
  onEnablePush?: () => void;
  onTestPush?: () => void;
  referralClaims: ReferralClaim[];
  leaderboard: LeaderboardEntry[];
  subView: AccountSubView;
  setSubView: (view: AccountSubView) => void;
  onOpenAnnouncement?: () => void;
  onOpenWatchAds?: () => void;
  onOpenAdmin?: () => void;
  sessionId?: string;
  onLogout: () => void;
  showToast: (msg: string) => void;
}

export function AccountViews({
  fbUser,
  profile,
  pubSet,
  paySet,
  myPayments,
  myWithdrawals = [],
  rewardLogs = [],
  announcements = [],
  notifications = [],
  mySupportTickets = [],
  hasAnyRegistration = false,
  canAccessAdmin = false,
  pushPermission = 'default',
  onEnablePush,
  onTestPush,
  referralClaims,
  leaderboard,
  subView,
  setSubView,
  onOpenWatchAds,
  onOpenAdmin,
  sessionId,
  onLogout,
  showToast,
}: AccountViewsProps) {
  const logoSrc = pubSet.logoUrl || DEFAULT_LOGO_URL;

  // Profile form state
  const [firstName, setFirstName] = useState(
    profile.firstName || profile.name.split(/\s+/)[0] || ''
  );
  const [lastName, setLastName] = useState(
    profile.lastName || profile.name.split(/\s+/).slice(1).join(' ') || ''
  );
  const [mobile, setMobile] = useState(profile.mobile || '');
  const [ign, setIgn] = useState(profile.ign || '');
  const [ffuid, setFfuid] = useState(profile.ffuid || '');
  const [savingProfile, setSavingProfile] = useState(false);

  useEffect(() => {
    setFirstName(profile.firstName || profile.name.split(/\s+/)[0] || '');
    setLastName(profile.lastName || profile.name.split(/\s+/).slice(1).join(' ') || '');
    setMobile(profile.mobile || '');
    setIgn(profile.ign || '');
    setFfuid(profile.ffuid || '');
  }, [profile.firstName, profile.lastName, profile.name, profile.mobile, profile.ign, profile.ffuid]);

  // Change password state
  const [curPass, setCurPass] = useState('');
  const [newPass, setNewPass] = useState('');
  const [confirmPass, setConfirmPass] = useState('');
  const [showCurPass, setShowCurPass] = useState(false);
  const [showNewPass, setShowNewPass] = useState(false);
  const [showConfirmPass, setShowConfirmPass] = useState(false);
  const [changingPass, setChangingPass] = useState(false);

  // Wallet state
  const [topAmt, setTopAmt] = useState('50');
  const [utrInput, setUtrInput] = useState('');
  const [paymentScreenshot, setPaymentScreenshot] = useState('');
  const [compressingShot, setCompressingShot] = useState(false);
  const [submittingUtr, setSubmittingUtr] = useState(false);
  const [walletTab, setWalletTab] = useState<'tx' | 'withdraw'>('tx');
  const [previewProofUrl, setPreviewProofUrl] = useState<string | null>(null);

  // Referral state
  const [claimCodeInput, setClaimCodeInput] = useState('');

  // Delete Account modal & Camera Verification Check modal
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [deletingAcc, setDeletingAcc] = useState(false);
  const [cameraModalOpen, setCameraModalOpen] = useState(false);

  const unclaimedReferrals = referralClaims.filter((c) => !c.claimedByReferrer);

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      showToast(`${label} copied`);
    } catch {
      showToast(`${label}: ${text}`);
    }
  };

  const handleSaveFullProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firstName.trim() || !ign.trim()) {
      return showToast('First Name and Free Fire IGN are required');
    }
    if (ffuid.trim() && !/^\d{6,14}$/.test(ffuid.trim())) {
      return showToast('Free Fire UID must be 6-14 digits');
    }
    setSavingProfile(true);
    try {
      await updateFullUserProfile(profile.uid, {
        firstName,
        lastName,
        mobile,
        ign,
        ffuid,
      });
      showToast('Profile updated successfully');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not update profile');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleUpdatePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!curPass || newPass.length < 6) {
      return showToast('Enter current password and a 6+ char new password');
    }
    if (newPass !== confirmPass) {
      return showToast('New password and confirmation do not match');
    }
    setChangingPass(true);
    try {
      await changePlayerPassword(fbUser, curPass, newPass);
      setCurPass('');
      setNewPass('');
      setConfirmPass('');
      showToast('Password updated successfully');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not update password');
    } finally {
      setChangingPass(false);
    }
  };

  const handleToggleNotice = async () => {
    const next = !(profile.importanceNotice ?? true);
    try {
      await updateImportanceNotice(profile.uid, next);
      showToast(next ? 'Important notices enabled' : 'Important notices muted');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not update preference');
    }
  };

  const handlePayUpi = () => {
    const amt = parseInt(topAmt, 10) || 0;
    if (amt < pubSet.minTopup) return showToast(`Minimum Rs. ${pubSet.minTopup}`);
    const upiUrl = `upi://pay?pa=${encodeURIComponent(paySet.upi)}&pn=${encodeURIComponent(
      pubSet.appName
    )}&am=${amt}&cu=INR&tn=${encodeURIComponent(`${pubSet.appName} coins`)}`;
    window.location.href = upiUrl;
    showToast(`UPI: ${paySet.upi} (Rs. ${amt})`);
  };

  const handlePaymentScreenshotFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      return showToast('Please select a valid image screenshot (JPG, PNG, WEBP)');
    }
    setCompressingShot(true);
    try {
      const compressed = await readCompressedImage(file, 720);
      setPaymentScreenshot(compressed);
      showToast('Payment screenshot attached');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not read screenshot');
    } finally {
      setCompressingShot(false);
    }
  };

  const handleSubmitUtr = async (e: React.FormEvent) => {
    e.preventDefault();
    const amt = parseInt(topAmt, 10) || 0;
    const utr = utrInput.trim();
    if (amt < pubSet.minTopup) return showToast(`Minimum Rs. ${pubSet.minTopup}`);
    if (!/^[a-zA-Z0-9]{10,20}$/.test(utr)) {
      return showToast('Enter valid 10-20 character UTR / transaction ID');
    }
    if (!paymentScreenshot) {
      return showToast('Please upload your UPI payment screenshot');
    }
    setSubmittingUtr(true);
    try {
      await submitUtrPayment(profile, amt, utr, paymentScreenshot);
      setUtrInput('');
      setPaymentScreenshot('');
      showToast('Submitted. Coins added after admin verification');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not submit payment');
    } finally {
      setSubmittingUtr(false);
    }
  };

  const handleApplyReferral = async () => {
    try {
      const res = await applyReferralCode(profile, claimCodeInput, pubSet.refUser, pubSet.refRef);
      if (res === 'ok') {
        setClaimCodeInput('');
        showToast(`${pubSet.refUser} bonus coins added`);
      } else if (res === 'used') {
        showToast('Referral code already used');
      } else if (res === 'self') {
        showToast('You cannot use your own referral code');
      } else {
        showToast('Invalid referral code');
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not apply referral code');
    }
  };

  const handleClaimPendingBonuses = async () => {
    if (unclaimedReferrals.length === 0) return;
    try {
      let runningUser = { ...profile };
      for (const c of unclaimedReferrals) {
        await claimReferralBonus(runningUser, c, pubSet.refRef);
        runningUser = { ...runningUser, coins: runningUser.coins + pubSet.refRef };
      }
      showToast(`Claimed ${unclaimedReferrals.length * pubSet.refRef} referral coins`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not claim referral coins');
    }
  };

  const handleConfirmDeleteAccount = async () => {
    setDeletingAcc(true);
    try {
      await deleteMyPlayerAccount(fbUser, profile, sessionId);
      showToast('Account deleted');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not delete account');
      setDeletingAcc(false);
      setDeleteConfirmOpen(false);
    }
  };

  /* ==================== SUBVIEW: UPDATE PROFILE ==================== */
  if (subView === 'edit_profile') {
    return (
      <div className="space-y-4 pb-8">
        <div className="flex items-center justify-between">
          <button
            type="button"
            onClick={() => setSubView('menu')}
            className="w-11 h-11 rounded-full bg-[#131e3d] border border-[#223564] flex items-center justify-center text-white"
            aria-label="Back to Account"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <h1 className="text-base font-extrabold text-white">Update Profile</h1>
          <div className="w-11" />
        </div>

        {/* Profile Information Card */}
        <form
          onSubmit={handleSaveFullProfile}
          className="rounded-3xl bg-white text-slate-900 p-5 shadow-lg space-y-4"
        >
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-full bg-blue-50 text-[#1a6eff] flex items-center justify-center">
              <UserIcon className="w-5 h-5" />
            </div>
            <h2 className="text-lg font-extrabold text-[#1a6eff]">Profile Information</h2>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-bold text-slate-700 block mb-1.5">First Name</label>
              <input
                type="text"
                value={firstName}
                onChange={(e) => setFirstName(e.target.value)}
                className="w-full h-11 rounded-xl border border-slate-300 px-3.5 text-sm font-semibold text-slate-900 outline-none focus:border-[#1a6eff]"
              />
            </div>
            <div>
              <label className="text-xs font-bold text-slate-700 block mb-1.5">Last Name</label>
              <input
                type="text"
                value={lastName}
                onChange={(e) => setLastName(e.target.value)}
                className="w-full h-11 rounded-xl border border-slate-300 px-3.5 text-sm font-semibold text-slate-900 outline-none focus:border-[#1a6eff]"
              />
            </div>
          </div>

          <div>
            <label className="text-xs font-bold text-slate-700 block mb-1.5">Email Address</label>
            <div className="h-11 rounded-xl border border-slate-300 bg-slate-50 px-3.5 flex items-center gap-2.5 text-sm text-slate-700">
              <Mail className="w-4 h-4 text-slate-400 shrink-0" />
              <span className="truncate">{profile.email}</span>
            </div>
          </div>

          <div>
            <label className="text-xs font-bold text-slate-700 block mb-1.5">Mobile Number</label>
            <div className="h-11 rounded-xl border border-slate-300 px-3.5 flex items-center gap-2.5">
              <Phone className="w-4 h-4 text-slate-400 shrink-0" />
              <input
                type="tel"
                inputMode="numeric"
                value={mobile}
                onChange={(e) => setMobile(e.target.value)}
                placeholder="10-digit mobile number"
                className="w-full bg-transparent text-sm font-semibold text-slate-900 outline-none font-mono"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1 border-t border-slate-100">
            <div>
              <label className="text-xs font-bold text-slate-700 block mb-1.5">Free Fire IGN</label>
              <input
                type="text"
                value={ign}
                onChange={(e) => setIgn(e.target.value)}
                placeholder="In-game name"
                className="w-full h-11 rounded-xl border border-slate-300 px-3.5 text-sm font-semibold text-slate-900 outline-none focus:border-[#1a6eff]"
              />
            </div>
            <div>
              <label className="text-xs font-bold text-slate-700 block mb-1.5">Free Fire UID</label>
              <input
                type="text"
                inputMode="numeric"
                value={ffuid}
                onChange={(e) => setFfuid(e.target.value)}
                placeholder="6-14 digit UID"
                className="w-full h-11 rounded-xl border border-slate-300 px-3.5 text-sm font-semibold text-slate-900 outline-none focus:border-[#1a6eff] font-mono"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={savingProfile}
            className="w-full h-12 rounded-xl bg-[#1a6eff] hover:bg-[#145cd9] text-sm font-extrabold text-white transition-colors"
          >
            {savingProfile ? 'Saving...' : 'Save Profile'}
          </button>
        </form>

        {/* Security · Change Password Card */}
        <form
          onSubmit={handleUpdatePassword}
          className="rounded-3xl bg-white text-slate-900 p-5 shadow-lg space-y-4"
        >
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-full bg-blue-50 text-[#1a6eff] flex items-center justify-center">
              <Shield className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-lg font-extrabold text-[#1a6eff] leading-tight">Security</h2>
              <p className="text-xs text-slate-500">Change Password</p>
            </div>
          </div>

          <div>
            <label className="text-xs font-bold text-slate-700 block mb-1.5">Current Password</label>
            <div className="h-11 rounded-xl border border-slate-300 px-3.5 flex items-center gap-2">
              <input
                type={showCurPass ? 'text' : 'password'}
                value={curPass}
                onChange={(e) => setCurPass(e.target.value)}
                placeholder="Enter current password"
                className="w-full bg-transparent text-sm text-slate-900 outline-none"
              />
              <button
                type="button"
                onClick={() => setShowCurPass((v) => !v)}
                className="text-slate-500 hover:text-slate-800"
                aria-label="Toggle current password"
              >
                {showCurPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <div>
            <label className="text-xs font-bold text-slate-700 block mb-1.5">New Password</label>
            <div className="h-11 rounded-xl border border-slate-300 px-3.5 flex items-center gap-2">
              <input
                type={showNewPass ? 'text' : 'password'}
                value={newPass}
                onChange={(e) => setNewPass(e.target.value)}
                placeholder="Enter new password"
                className="w-full bg-transparent text-sm text-slate-900 outline-none"
              />
              <button
                type="button"
                onClick={() => setShowNewPass((v) => !v)}
                className="text-slate-500 hover:text-slate-800"
                aria-label="Toggle new password"
              >
                {showNewPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <div>
            <label className="text-xs font-bold text-slate-700 block mb-1.5">
              Confirm New Password
            </label>
            <div className="h-11 rounded-xl border border-slate-300 px-3.5 flex items-center gap-2">
              <input
                type={showConfirmPass ? 'text' : 'password'}
                value={confirmPass}
                onChange={(e) => setConfirmPass(e.target.value)}
                placeholder="Confirm new password"
                className="w-full bg-transparent text-sm text-slate-900 outline-none"
              />
              <button
                type="button"
                onClick={() => setShowConfirmPass((v) => !v)}
                className="text-slate-500 hover:text-slate-800"
                aria-label="Toggle confirm password"
              >
                {showConfirmPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={changingPass}
            className="w-full h-12 rounded-xl bg-[#1a6eff] hover:bg-[#145cd9] text-sm font-extrabold text-white flex items-center justify-center gap-2"
          >
            <Lock className="w-4 h-4" />
            <span>{changingPass ? 'Updating...' : 'Update Password'}</span>
          </button>
        </form>
      </div>
    );
  }

  /* ==================== SUBVIEW: WITHDRAWAL ==================== */
  if (subView === 'withdrawal') {
    return (
      <WithdrawalView
        profile={profile}
        pubSet={pubSet}
        myWithdrawals={myWithdrawals}
        onBack={() => setSubView('wallet')}
        onCopy={copyText}
        showToast={showToast}
      />
    );
  }

  /* ==================== SUBVIEW: MY WALLET ==================== */
  if (subView === 'wallet') {
    const withdrawRate = Math.max(1, Number(pubSet.withdrawCoinRate) || 120);
    const winningCoins = Math.min(profile.coins, Math.max(0, Number(profile.winningCoins) || 0));
    const nonWinningCoins = Math.max(0, profile.coins - winningCoins);
    const bonusCoins = Math.min(nonWinningCoins, Math.max(0, Number(profile.watchCoins) || 0));
    const playCoins = Math.max(0, nonWinningCoins - bonusCoins);

    return (
      <div className="space-y-4 pb-8">
        <div className="flex items-center justify-between">
          <button
            type="button"
            onClick={() => setSubView('menu')}
            className="w-11 h-11 rounded-full bg-[#131e3d] border border-[#223564] flex items-center justify-center text-white"
            aria-label="Back to Account"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div className="text-center">
            <h1 className="text-base font-extrabold text-white">My Wallet</h1>
            <p className="text-[10px] font-bold tracking-[0.22em] text-[#94a3b8] uppercase">
              {pubSet.tagline || 'PLAY · EARN · WIN'}
            </p>
          </div>
          <div className="w-11" />
        </div>

        {/* Blue Gradient Hero Balance Card (No Expiry) */}
        <div className="rounded-3xl bg-gradient-to-br from-[#2563eb] via-[#1d4ed8] to-[#1e3a8a] p-5 shadow-xl border border-sky-400/30 space-y-4">
          <div className="flex items-center gap-4">
            <AgCoinIcon size="lg" />
            <div>
              <p className="text-xs font-bold text-sky-100">Total Balance</p>
              <div className="text-4xl font-black text-white tabular-nums leading-tight mt-0.5">
                {profile.coins}
              </div>
              <p className="text-xs font-bold text-sky-100/90 mt-0.5">
                Withdrawable Win Coins: <span className="text-[#facc15]">{winningCoins} 𝐀𝐆</span>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 rounded-xl bg-white/10 px-3 py-2 text-xs text-sky-50">
            <ShieldCheck className="w-4 h-4 text-emerald-300 shrink-0" />
            <span>
              Only Game Win Coins withdrawable (Play ₹10–₹100 · UPI ₹1,000–₹5,000) ·{' '}
              {withdrawRate} 𝐀𝐆 = ₹1
            </span>
          </div>

          <button
            type="button"
            onClick={() => setSubView('withdrawal')}
            className="w-full h-12 rounded-2xl bg-white/20 hover:bg-white/25 backdrop-blur-sm text-sm font-extrabold text-white flex items-center justify-center gap-2 transition-colors border border-white/20"
          >
            <Landmark className="w-4 h-4" />
            <span>Withdraw Win Coins</span>
          </button>
        </div>

        {/* 3 Breakdown Cards (UPI/Play vs Winning vs Bonus Coins - Zero Expiry) */}
        <div className="grid grid-cols-3 gap-2.5 text-center">
          <div className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-3.5 space-y-1">
            <Gamepad2 className="w-5 h-5 text-slate-300 mx-auto" />
            <p className="text-[11px] font-semibold text-[#94a3b8]">Play / UPI</p>
            <div className="inline-flex items-center justify-center gap-1 text-lg font-black text-white tabular-nums">
              <AgCoinIcon size="xs" />
              <span>{playCoins}</span>
            </div>
            <p className="text-[9px] text-slate-400">Match play only</p>
          </div>
          <div className="rounded-2xl border border-amber-400/40 bg-[#0b1530] p-3.5 space-y-1">
            <Trophy className="w-5 h-5 text-[#facc15] mx-auto" />
            <p className="text-[11px] font-semibold text-[#facc15]">Game Win</p>
            <div className="inline-flex items-center justify-center gap-1 text-lg font-black text-white tabular-nums">
              <AgCoinIcon size="xs" />
              <span>{winningCoins}</span>
            </div>
            <p className="text-[9px] text-emerald-400 font-bold">Withdrawable</p>
          </div>
          <div className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-3.5 space-y-1">
            <Crown className="w-5 h-5 text-amber-400 mx-auto" />
            <p className="text-[11px] font-semibold text-[#94a3b8]">Bonus Coins</p>
            <div className="inline-flex items-center justify-center gap-1 text-lg font-black text-white tabular-nums">
              <AgCoinIcon size="xs" />
              <span>{bonusCoins}</span>
            </div>
            <p className="text-[9px] text-slate-400">Match play only</p>
          </div>
        </div>

        {/* Earn More Coins CTA Card */}
        {onOpenWatchAds && pubSet.earnEnabled !== false && pubSet.watchAdsEnabled !== false ? (
          <div className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-4 space-y-3">
            <div>
              <h2 className="text-sm font-extrabold text-white">⚡ Earn More Coins</h2>
              <p className="text-xs text-[#94a3b8] mt-0.5">Watch ads &amp; earn real 𝐀𝐆 rewards</p>
            </div>
            <button
              type="button"
              onClick={onOpenWatchAds}
              className="w-full rounded-2xl bg-gradient-to-r from-[#2563eb] to-[#1d4ed8] hover:from-[#1d4ed8] hover:to-[#1e40af] p-4 flex items-center justify-between gap-3 text-left transition-colors shadow"
            >
              <div className="flex items-center gap-3">
                <span className="w-11 h-11 rounded-xl bg-amber-300/25 border border-amber-200/30 flex items-center justify-center shrink-0">
                  <Play className="w-5 h-5 text-white fill-white" />
                </span>
                <div>
                  <p className="text-sm font-extrabold text-white">Watch Ads</p>
                  <p className="text-xs text-sky-100">Watch short videos &amp; get 𝐀𝐆 coins</p>
                </div>
              </div>
              <ChevronRight className="w-5 h-5 text-white shrink-0" />
            </button>
          </div>
        ) : null}

        {/* Add Coins via UPI */}
        <details className="ag-card group">
          <summary className="cursor-pointer list-none flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 text-[15px] font-extrabold text-white">
              <PlusCircle className="w-4 h-4 text-[#38bdf8]" />
              <span>Add 𝐀𝐆 Coins via UPI</span>
            </span>
            <span className="text-xs font-bold text-[#38bdf8]">Min Rs. {pubSet.minTopup}</span>
          </summary>

          <div className="pt-3">
            <div className="flex flex-wrap gap-2 my-2">
              {parseQuickTopupPresets(pubSet.quickTopupPresets).map((amt) => (
                <button
                  key={amt}
                  type="button"
                  onClick={() => setTopAmt(String(amt))}
                  className={`px-3.5 py-2 rounded-md border text-xs font-semibold transition-colors ${
                    Number(topAmt) === amt
                      ? 'bg-[#2f7bff] border-[#2f7bff] text-white'
                      : 'bg-[#060a14] border-[#22345c] text-[#e9eefb]'
                  }`}
                >
                  Rs. {amt}
                </button>
              ))}
            </div>

            <input
              type="number"
              inputMode="numeric"
              className="ag-input font-mono"
              value={topAmt}
              onChange={(e) => setTopAmt(e.target.value)}
              placeholder="Amount in Rs."
            />

            <div className="flex items-center justify-between gap-2 text-xs text-[#7d8db0] mt-1 mb-1">
              <span>
                Pay to UPI: <b className="text-[#e9eefb] font-mono">{paySet.upi}</b>
              </span>
              <button
                type="button"
                onClick={() => copyText(paySet.upi, 'UPI ID')}
                className="text-[#38bdf8] hover:underline font-semibold"
              >
                Copy UPI
              </button>
            </div>

            <button type="button" className="ag-btn" onClick={handlePayUpi}>
              Step 1: Pay with UPI
            </button>

            <form onSubmit={handleSubmitUtr} className="space-y-3 mt-3.5">
              <div>
                <p className="text-[12.5px] text-[#cbd5e1] font-semibold mb-1">
                  Step 2: Enter UTR Number &amp; Upload Payment Screenshot
                </p>
                <p className="text-[11px] text-[#7d8db0] mb-1.5">
                  Both 10-20 char UTR / Transaction ID and UPI payment screenshot are required.
                </p>
                <input
                  type="text"
                  className="ag-input font-mono"
                  value={utrInput}
                  onChange={(e) => setUtrInput(e.target.value)}
                  placeholder="UTR / Transaction ID (10-20 chars)"
                />
              </div>

              {/* Payment Screenshot Upload Section */}
              <div className="rounded-xl border border-dashed border-[#2b457a] bg-[#070f24] p-3 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <ImagePlus className="w-4 h-4 text-[#38bdf8]" />
                    <span className="text-xs font-bold text-white">
                      Payment Screenshot <span className="text-rose-400">*</span>
                    </span>
                  </div>
                  {paymentScreenshot ? (
                    <button
                      type="button"
                      onClick={() => setPaymentScreenshot('')}
                      className="text-[11px] font-bold text-rose-400 hover:underline"
                    >
                      Remove
                    </button>
                  ) : null}
                </div>

                {paymentScreenshot ? (
                  <div className="space-y-2">
                    <div className="relative rounded-lg overflow-hidden border border-[#22396e] bg-[#040917] max-h-56 flex items-center justify-center">
                      <img
                        src={paymentScreenshot}
                        alt="Uploaded payment screenshot"
                        className="max-h-56 w-auto object-contain"
                      />
                    </div>
                    <label className="flex items-center justify-center gap-1.5 h-9 rounded-lg border border-[#264175] bg-[#0d1938] text-xs font-bold text-[#38bdf8] cursor-pointer hover:bg-[#13234d]">
                      <Upload className="w-3.5 h-3.5" />
                      <span>{compressingShot ? 'Processing...' : 'Change Screenshot'}</span>
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        disabled={compressingShot}
                        onChange={handlePaymentScreenshotFile}
                      />
                    </label>
                  </div>
                ) : (
                  <label className="flex flex-col items-center justify-center gap-1.5 py-5 px-3 rounded-lg border border-[#1c305c] bg-[#0a1533] hover:bg-[#101f47] cursor-pointer transition-colors text-center">
                    <div className="w-10 h-10 rounded-full bg-sky-500/15 text-[#38bdf8] flex items-center justify-center">
                      <Upload className="w-5 h-5" />
                    </div>
                    <span className="text-xs font-bold text-white">
                      {compressingShot ? 'Compressing screenshot...' : 'Tap to Upload Payment Screenshot'}
                    </span>
                    <span className="text-[10.5px] text-[#7d8db0]">
                      GPay, PhonePe, Paytm or UPI confirmation screenshot
                    </span>
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      disabled={compressingShot}
                      onChange={handlePaymentScreenshotFile}
                    />
                  </label>
                )}
              </div>

              <button
                type="submit"
                className="ag-btn ghost"
                disabled={submittingUtr || compressingShot}
              >
                {submittingUtr ? 'Submitting...' : 'Submit Payment & Screenshot'}
              </button>
            </form>
          </div>
        </details>

        {/* Transactions Card: Wallet Transaction | Withdraw */}
        <div className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-4 space-y-3">
          <div className="flex items-center gap-2">
            <Clock className="w-4 h-4 text-[#94a3b8]" />
            <h2 className="text-sm font-extrabold text-white">Transactions</h2>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setWalletTab('tx')}
              className={`h-10 rounded-xl text-xs font-extrabold border transition-colors ${
                walletTab === 'tx'
                  ? 'bg-[#2563eb] border-[#2563eb] text-white'
                  : 'bg-[#091229] border-[#1d315c] text-[#94a3b8]'
              }`}
            >
              Wallet Transaction
            </button>
            <button
              type="button"
              onClick={() => setWalletTab('withdraw')}
              className={`h-10 rounded-xl text-xs font-extrabold border transition-colors ${
                walletTab === 'withdraw'
                  ? 'bg-[#2563eb] border-[#2563eb] text-white'
                  : 'bg-[#091229] border-[#1d315c] text-[#94a3b8]'
              }`}
            >
              Withdraw ({myWithdrawals.length})
            </button>
          </div>

          {walletTab === 'tx' ? (
            <div className="space-y-2.5 pt-1">
              {myPayments.map((p) => (
                <div
                  key={`pay_${p.id}`}
                  className="rounded-xl border border-[#1a2c54] bg-[#091229] p-3 flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    {p.screenshotUrl ? (
                      <button
                        type="button"
                        onClick={() => setPreviewProofUrl(p.screenshotUrl || null)}
                        className="w-10 h-10 rounded-xl overflow-hidden border border-[#2b457a] bg-[#040917] shrink-0"
                        title="View uploaded payment screenshot"
                      >
                        <img
                          src={p.screenshotUrl}
                          alt="Payment proof"
                          className="w-full h-full object-cover"
                        />
                      </button>
                    ) : (
                      <span className="w-9 h-9 rounded-xl bg-sky-500/15 text-sky-400 flex items-center justify-center shrink-0">
                        <ArrowUpRight className="w-4 h-4" />
                      </span>
                    )}
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-white truncate">
                        UPI Top-Up · Rs. {p.amount}
                      </p>
                      <p className="text-[11px] text-[#7d8db0] font-mono truncate">
                        {formatFirestoreTime(p.createdAt)} · {p.utr}
                      </p>
                      {p.screenshotUrl ? (
                        <button
                          type="button"
                          onClick={() => setPreviewProofUrl(p.screenshotUrl || null)}
                          className="text-[10.5px] font-bold text-[#38bdf8] hover:underline mt-0.5"
                        >
                          View Screenshot
                        </button>
                      ) : null}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="text-xs font-extrabold text-emerald-400 tabular-nums">
                      +{Math.round(p.amount * (pubSet.coinRate || 1))} 𝐀𝐆
                    </p>
                    <p
                      className={`text-[10px] uppercase font-bold ${
                        p.status === 'approved'
                          ? 'text-emerald-400'
                          : p.status === 'rejected'
                          ? 'text-red-400'
                          : 'text-amber-400'
                      }`}
                    >
                      {p.status}
                    </p>
                  </div>
                </div>
              ))}

              {rewardLogs.map((log) => (
                <div
                  key={`rew_${log.id}`}
                  className="rounded-xl border border-[#1a2c54] bg-[#091229] p-3 flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="w-9 h-9 rounded-xl bg-amber-400/15 flex items-center justify-center shrink-0">
                      <AgCoinIcon size="xs" />
                    </span>
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-white truncate">{log.label}</p>
                      <p className="text-[11px] text-[#7d8db0] truncate">
                        {formatFirestoreTime(log.createdAt)}
                      </p>
                    </div>
                  </div>
                  <span className="text-xs font-extrabold text-emerald-400 shrink-0 tabular-nums">
                    +{log.amount} 𝐀𝐆
                  </span>
                </div>
              ))}

              {myPayments.length === 0 && rewardLogs.length === 0 ? (
                <p className="text-xs text-[#7d8db0] py-3 text-center">No wallet transactions yet.</p>
              ) : null}
            </div>
          ) : (
            <div className="space-y-2.5 pt-1">
              {myWithdrawals.length > 0 ? (
                myWithdrawals.map((w) => {
                  const isPlay = w.method === 'google_play';
                  const target = w.payoutTarget || w.upiId || '';
                  return (
                    <div
                      key={w.id}
                      className="rounded-xl border border-[#1a2c54] bg-[#091229] p-3 space-y-2"
                    >
                      <div className="flex items-center justify-between gap-3">
                        <div className="flex items-center gap-2.5 min-w-0">
                          {isPlay ? (
                            <RedeemCodePhoto src={pubSet.redeemLogoUrl} size="xs" />
                          ) : (
                            <UpiMethodPhoto src={pubSet.upiLogoUrl} size="xs" />
                          )}
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-white truncate">
                              {isPlay ? 'Redeem Code' : 'UPI Payout'} · Rs. {w.amountRs} ({w.coinsRequested} 𝐀𝐆)
                            </p>
                            <p className="text-[11px] text-[#7d8db0] font-mono truncate mt-0.5">
                              {isPlay ? `Email: ${target}` : `UPI: ${target}`} ·{' '}
                              {formatFirestoreTime(w.createdAt)}
                            </p>
                          </div>
                        </div>
                        <span
                          className={`text-[10px] uppercase font-bold tracking-wider shrink-0 ${
                            w.status === 'approved'
                              ? 'text-emerald-400'
                              : w.status === 'rejected'
                              ? 'text-red-400'
                              : 'text-amber-400'
                          }`}
                        >
                          {w.status}
                        </span>
                      </div>

                      {w.status === 'approved' && isPlay && w.redeemCode ? (
                        <div className="rounded-lg border border-emerald-500/40 bg-emerald-950/40 px-3 py-2 flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <p className="text-[10px] uppercase font-bold tracking-wider text-emerald-300">
                              Google Play Redeem Code
                            </p>
                            <p className="text-xs font-black font-mono text-white tracking-wider truncate">
                              {w.redeemCode}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => copyText(w.redeemCode || '', 'Redeem code')}
                            className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold flex items-center gap-1 shrink-0"
                          >
                            <Copy className="w-3.5 h-3.5" />
                            <span>Copy</span>
                          </button>
                        </div>
                      ) : null}
                    </div>
                  );
                })
              ) : (
                <p className="text-xs text-[#7d8db0] py-3 text-center">
                  No withdrawals yet. Tap Withdraw Win Coins above to request a payout.
                </p>
              )}
            </div>
          )}
        </div>
      </div>
    );
  }

  /* ==================== SUBVIEW: MY STATISTICS ==================== */
  if (subView === 'stats') {
    return (
      <div className="space-y-4 pb-8">
        <div className="flex items-center justify-between">
          <button
            type="button"
            onClick={() => setSubView('menu')}
            className="w-11 h-11 rounded-full bg-[#131e3d] border border-[#223564] flex items-center justify-center text-white"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <h1 className="text-base font-extrabold text-white">My Statistics</h1>
          <div className="w-11" />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div className="ag-stat">
            <b>{profile.matchesPlayed || 0}</b>
            <small>Matches Played</small>
          </div>
          <div className="ag-stat">
            <b>{profile.totalKills || 0}</b>
            <small>Total Killed</small>
          </div>
          <div className="ag-stat">
            <b>{profile.rewardsEarned || 0}</b>
            <small>Rewards Earned</small>
          </div>
          <div className="ag-stat">
            <b>{profile.dailyStreak || 0} / 7</b>
            <small>Daily Streak</small>
          </div>
        </div>
      </div>
    );
  }

  /* ==================== SUBVIEW: TOP PLAYERS / LEADERBOARD ==================== */
  if (subView === 'leaderboard') {
    return <LeaderboardView leaderboard={leaderboard} onBack={() => setSubView('menu')} />;
  }

  /* ==================== SUBVIEW: REFER & EARN ==================== */
  if (subView === 'refer') {
    const shareReferral = async () => {
      const msg = `Join ${pubSet.appName} Free Fire eSports. Use my code ${profile.refCode} to get ${pubSet.refUser} free 𝐀𝐆 coins.`;
      if (navigator.share) {
        try {
          await navigator.share({ text: msg });
          return;
        } catch {
          // Fallback to copy
        }
      }
      await copyText(profile.refCode, 'Referral code');
    };

    return (
      <ReferEarnView
        profile={profile}
        pubSet={pubSet}
        referralClaims={referralClaims}
        claimCodeInput={claimCodeInput}
        setClaimCodeInput={setClaimCodeInput}
        onApplyReferral={handleApplyReferral}
        onClaimPendingBonuses={handleClaimPendingBonuses}
        onCopy={copyText}
        onShare={shareReferral}
        onBack={() => setSubView('menu')}
      />
    );
  }

  /* ==================== SUBVIEW: GMAIL INBOX & SUPPORT MAIL ==================== */
  if (subView === 'gmail') {
    const resolvedSupport =
      !pubSet.supportEmail || isAdminEmail(pubSet.supportEmail)
        ? DEFAULT_SUPPORT_EMAIL
        : pubSet.supportEmail;
    return (
      <div className="pb-8">
        <GmailWorkspacePanel
          title="Gmail Inbox"
          subtitle="Read & send emails with your Google account"
          defaultToEmail={resolvedSupport}
          defaultSubject={`${pubSet.appName} Support Inquiry (${profile.ign || profile.name})`}
          mode="player"
          onBack={() => setSubView('menu')}
          showToast={showToast}
        />
      </div>
    );
  }

  /* ==================== SUBVIEW: SUPPORT CENTER ==================== */
  if (subView === 'support') {
    return (
      <SupportCenterView
        pubSet={pubSet}
        profile={profile}
        myTickets={mySupportTickets}
        onBack={() => setSubView('menu')}
        onOpenGmail={() => setSubView('gmail')}
        onCopy={copyText}
        showToast={showToast}
      />
    );
  }

  /* ==================== SUBVIEW: ANNOUNCEMENTS & NOTIFICATIONS ==================== */
  if (subView === 'announcements') {
    return (
      <AnnouncementsView
        announcements={announcements}
        notifications={notifications}
        profile={profile}
        hasAnyRegistration={hasAnyRegistration}
        pushPermission={pushPermission}
        onEnablePush={onEnablePush}
        onTestPush={onTestPush}
        pubSet={pubSet}
        onBack={() => setSubView('menu')}
      />
    );
  }

  /* ==================== SUBVIEW: ABOUT / FAQ / PRIVACY / TERMS ==================== */
  if (
    subView === 'about' ||
    subView === 'faq' ||
    subView === 'privacy' ||
    subView === 'terms'
  ) {
    return (
      <LegalDocumentView mode={subView} pubSet={pubSet} onBack={() => setSubView('menu')} />
    );
  }

  /* ==================== MAIN ACCOUNT TAB ==================== */
  return (
    <div className="pb-8">
      {/* Curved Navy -> Light Account Surface */}
      <div className="pt-4 pb-10 text-center relative">
        <div className="w-24 h-24 rounded-full border-4 border-white shadow-xl mx-auto overflow-hidden bg-[#0a142d] relative z-10">
          <img
            src={logoSrc}
            alt={pubSet.appName}
            className="w-full h-full object-cover"
            referrerPolicy="no-referrer"
          />
        </div>
        <h2 className="text-lg font-extrabold text-white mt-2.5">{profile.ign || profile.name}</h2>
        <p className="text-xs text-[#94a3b8]">
          {profile.ffuid ? `FF UID: ${profile.ffuid}` : 'Tap My Profile to add Free Fire UID'}
        </p>
      </div>

      {/* White Rounded Sheet Container matching reference Account tab */}
      <div className="rounded-3xl bg-[#f1f5f9] text-slate-900 p-4 space-y-5 shadow-xl">
        {/* 3-Column Stats Summary */}
        <div className="rounded-2xl bg-white p-4 shadow-sm grid grid-cols-3 divide-x divide-slate-100 text-center">
          <div>
            <div className="text-2xl font-extrabold text-slate-900 tabular-nums">
              {profile.matchesPlayed || 0}
            </div>
            <div className="text-[11px] font-medium text-slate-500 mt-0.5 leading-tight">
              Matches
              <br />
              Played
            </div>
          </div>
          <div>
            <div className="text-2xl font-extrabold text-slate-900 tabular-nums">
              {profile.totalKills || 0}
            </div>
            <div className="text-[11px] font-medium text-slate-500 mt-0.5 leading-tight">
              Total
              <br />
              Killed
            </div>
          </div>
          <div>
            <div className="inline-flex items-center justify-center gap-1.5 text-2xl font-extrabold text-slate-900 tabular-nums">
              <AgCoinIcon size="sm" />
              {profile.rewardsEarned || 0}
            </div>
            <div className="text-[11px] font-medium text-slate-500 mt-0.5 leading-tight">
              Rewards
              <br />
              Earned
            </div>
          </div>
        </div>

        {/* ADMIN ACCESS CARD (Authorized Admin Only) */}
        {(canAccessAdmin || isAdminEmail(profile.email)) && onOpenAdmin ? (
          <button
            type="button"
            onClick={onOpenAdmin}
            className="w-full rounded-2xl bg-[#0b1633] text-white p-4 flex items-center justify-between shadow-md border border-sky-400/40 hover:bg-[#112046] transition-colors"
          >
            <span className="flex items-center gap-3 text-left">
              <span className="w-10 h-10 rounded-xl bg-sky-500/20 text-[#38bdf8] flex items-center justify-center shrink-0">
                <Shield className="w-5 h-5" />
              </span>
              <span>
                <span className="block text-sm font-extrabold text-white">Open Admin Panel</span>
                <span className="block text-[11px] text-sky-300">
                  Manage matches, users, settings &amp; payouts
                </span>
              </span>
            </span>
            <ChevronRight className="w-4 h-4 text-[#38bdf8] shrink-0" />
          </button>
        ) : null}

        {/* ACCOUNT Section */}
        <div className="space-y-2">
          <p className="text-xs font-extrabold tracking-widest text-slate-500 px-1">ACCOUNT</p>
          <div className="space-y-2.5">
            {[
              {
                label: 'My Profile',
                icon: <UserIcon className="w-4 h-4 text-[#0ea5e9]" />,
                onClick: () => setSubView('edit_profile'),
              },
              {
                label: 'My Wallet',
                icon: <Wallet className="w-4 h-4 text-[#0ea5e9]" />,
                onClick: () => setSubView('wallet'),
              },
              {
                label: 'My Statistics',
                icon: <BarChart3 className="w-4 h-4 text-[#0ea5e9]" />,
                onClick: () => setSubView('stats'),
              },
              ...(pubSet.leaderboardEnabled !== false
                ? [
                    {
                      label: 'Top Players',
                      icon: <Trophy className="w-4 h-4 text-[#0ea5e9]" />,
                      onClick: () => setSubView('leaderboard'),
                    },
                  ]
                : []),
              ...(pubSet.referralEnabled !== false
                ? [
                    {
                      label: 'Refer & Earn',
                      icon: <Gift className="w-4 h-4 text-[#0ea5e9]" />,
                      onClick: () => setSubView('refer'),
                    },
                  ]
                : []),
            ].map((item) => (
              <button
                key={item.label}
                type="button"
                onClick={item.onClick}
                className="w-full h-14 rounded-2xl bg-white px-4 flex items-center justify-between shadow-sm hover:bg-slate-50 transition-colors"
              >
                <span className="flex items-center gap-3 text-sm font-bold text-slate-800">
                  {item.icon}
                  <span>{item.label}</span>
                </span>
                <ChevronRight className="w-4 h-4 text-[#0ea5e9]" />
              </button>
            ))}
          </div>
        </div>

        {/* PREFERENCES Section */}
        <div className="space-y-2">
          <p className="text-xs font-extrabold tracking-widest text-slate-500 px-1">PREFERENCES</p>
          <div className="space-y-2.5">
            <button
              type="button"
              onClick={() => setSubView('announcements')}
              className="w-full h-14 rounded-2xl bg-white px-4 flex items-center justify-between shadow-sm hover:bg-slate-50 transition-colors"
            >
              <span className="flex items-center gap-3 text-sm font-bold text-slate-800">
                <Flag className="w-4 h-4 text-[#0ea5e9]" />
                <span>Announcement</span>
              </span>
              <ChevronRight className="w-4 h-4 text-[#0ea5e9]" />
            </button>
            <div className="w-full h-14 rounded-2xl bg-white px-4 flex items-center justify-between shadow-sm">
              <span className="flex items-center gap-3 text-sm font-bold text-slate-800">
                <Bell className="w-4 h-4 text-[#0ea5e9]" />
                <span>Importance Notice</span>
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={profile.importanceNotice ?? true}
                onClick={handleToggleNotice}
                className={`w-12 h-7 rounded-full p-1 transition-colors ${
                  profile.importanceNotice ?? true ? 'bg-[#1a6eff]' : 'bg-slate-300'
                }`}
              >
                <span
                  className={`block w-5 h-5 rounded-full bg-white shadow transition-transform ${
                    profile.importanceNotice ?? true ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>
            <a
              href={pubSet.whatsappUrl || DEFAULT_WHATSAPP_CHANNEL_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="w-full h-14 rounded-2xl bg-white px-4 flex items-center justify-between shadow-sm hover:bg-emerald-50 transition-colors"
            >
              <span className="flex items-center gap-3 text-sm font-bold text-slate-800">
                <MessageCircle className="w-4 h-4 text-emerald-600" />
                <span>WhatsApp Channel · {pubSet.appName}</span>
              </span>
              <ChevronRight className="w-4 h-4 text-emerald-600" />
            </a>
            <button
              type="button"
              onClick={() => setCameraModalOpen(true)}
              className="w-full h-14 rounded-2xl bg-white px-4 flex items-center justify-between shadow-sm hover:bg-slate-50 transition-colors"
            >
              <span className="flex items-center gap-3 text-sm font-bold text-slate-800">
                <Camera className="w-4 h-4 text-[#0ea5e9]" />
                <span>Fair-Play Camera Check</span>
              </span>
              <span className="text-[11px] font-bold text-sky-600">
                {profile.cameraSessionActive ? 'Live' : 'Opt-in'}
              </span>
            </button>
            <PWAInstallButton appName={pubSet.appName} />
          </div>
        </div>

        {/* SUPPORT & LEGAL Section */}
        <div className="space-y-2">
          <p className="text-xs font-extrabold tracking-widest text-slate-500 px-1">
            SUPPORT &amp; LEGAL
          </p>
          <div className="space-y-2.5">
            {[
              {
                label: 'Gmail Inbox',
                icon: <Mail className="w-4 h-4 text-rose-500" />,
                onClick: () => setSubView('gmail'),
              },
              {
                label: 'Contact Us',
                icon: <Headphones className="w-4 h-4 text-[#0ea5e9]" />,
                onClick: () => setSubView('support'),
              },
              {
                label: 'FAQ',
                icon: <HelpCircle className="w-4 h-4 text-[#0ea5e9]" />,
                onClick: () => setSubView('faq'),
              },
              {
                label: 'About Us',
                icon: <Info className="w-4 h-4 text-[#0ea5e9]" />,
                onClick: () => setSubView('about'),
              },
              {
                label: 'Privacy Policy',
                icon: <Lock className="w-4 h-4 text-[#0ea5e9]" />,
                onClick: () => setSubView('privacy'),
              },
              {
                label: 'Terms & Conditions',
                icon: <ShieldCheck className="w-4 h-4 text-[#0ea5e9]" />,
                onClick: () => setSubView('terms'),
              },
            ].map((item) => (
              <button
                key={item.label}
                type="button"
                onClick={item.onClick}
                className="w-full h-14 rounded-2xl bg-white px-4 flex items-center justify-between shadow-sm hover:bg-slate-50 transition-colors"
              >
                <span className="flex items-center gap-3 text-sm font-bold text-slate-800">
                  {item.icon}
                  <span>{item.label}</span>
                </span>
                <ChevronRight className="w-4 h-4 text-[#0ea5e9]" />
              </button>
            ))}

            <button
              type="button"
              onClick={() => setDeleteConfirmOpen(true)}
              className="w-full h-14 rounded-2xl bg-white px-4 flex items-center justify-between shadow-sm hover:bg-red-50 transition-colors"
            >
              <span className="flex items-center gap-3 text-sm font-bold text-red-600">
                <Trash2 className="w-4 h-4" />
                <span>Delete Account</span>
              </span>
              <ChevronRight className="w-4 h-4 text-red-400" />
            </button>

            <button
              type="button"
              onClick={onLogout}
              className="w-full h-12 rounded-2xl bg-slate-900 text-white font-bold text-sm flex items-center justify-center gap-2 hover:bg-slate-800"
            >
              <LogOut className="w-4 h-4" />
              <span>Logout</span>
            </button>
          </div>
        </div>
      </div>

      {/* Delete Account Modal */}
      {deleteConfirmOpen ? (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setDeleteConfirmOpen(false);
          }}
        >
          <div className="w-full max-w-sm rounded-2xl border border-red-800/70 bg-[#0b142b] p-5 space-y-3 text-white">
            <h3 className="text-base font-bold text-red-400">Delete Account?</h3>
            <p className="text-xs text-[#cbd5e1] leading-relaxed">
              This will permanently remove your player profile and stats from {pubSet.appName}. Any
              remaining coins cannot be recovered.
            </p>
            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={() => setDeleteConfirmOpen(false)}
                className="flex-1 h-10 rounded-xl border border-[#243966] text-xs font-bold text-slate-300"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deletingAcc}
                onClick={handleConfirmDeleteAccount}
                className="flex-1 h-10 rounded-xl bg-red-600 hover:bg-red-500 text-xs font-bold text-white"
              >
                {deletingAcc ? 'Deleting...' : 'Delete Forever'}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {previewProofUrl ? (
        <div
          className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setPreviewProofUrl(null);
          }}
        >
          <div className="w-full max-w-md rounded-2xl border border-[#22396e] bg-[#0b142b] p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-white">Payment Screenshot</h3>
              <button
                type="button"
                onClick={() => setPreviewProofUrl(null)}
                className="w-8 h-8 rounded-lg bg-[#111f42] text-slate-300 flex items-center justify-center"
                aria-label="Close screenshot"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="rounded-xl overflow-hidden bg-[#040917] border border-[#1d315c] max-h-[70vh] flex items-center justify-center">
              <img
                src={previewProofUrl}
                alt="Payment screenshot"
                className="max-h-[70vh] w-auto object-contain"
              />
            </div>
          </div>
        </div>
      ) : null}

      <CameraConsentModal
        open={cameraModalOpen}
        uid={fbUser.uid}
        profile={profile}
        onClose={() => setCameraModalOpen(false)}
        showToast={showToast}
      />
    </div>
  );
}
