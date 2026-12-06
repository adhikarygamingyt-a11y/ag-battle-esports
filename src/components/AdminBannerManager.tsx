import { Eye, Image as ImageIcon, MessageCircle, RotateCcw, Save, Upload } from 'lucide-react';
import { useState } from 'react';
import { getDefaultMatchBannerImage, getDefaultModeImage } from '../assets/modeArtwork';
import { DEFAULT_LOGO_URL } from '../firebase';
import {
  restoreModeBannerDefault,
  saveAppSettings,
  saveModeBannerImage,
  saveTournamentImage,
} from '../services/agBattleService';
import {
  ModeBanner,
  PaymentSettings,
  PublicSettings,
  TOURNAMENT_MODES,
  Tournament,
  TournamentMode,
} from '../types/ag';
import { modeToBannerId, readCroppedImage } from '../utils/imageUtils';

interface SocialMediaBannerManagerProps {
  setDraft: PublicSettings;
  setSetDraft: React.Dispatch<React.SetStateAction<PublicSettings>>;
  upiDraft: string;
  paySet: PaymentSettings;
  showToast: (msg: string) => void;
}

type PlatformKey = 'whatsapp' | 'instagram' | 'youtube';

const PLATFORM_CARDS: {
  key: PlatformKey;
  title: string;
  badge: string;
  headlineTop: string;
  headlineBottom: string;
  gradient: string;
  badgeColor: string;
  accentBorder: string;
  urlField: 'whatsappBannerUrl' | 'instagramBannerUrl' | 'youtubeBannerUrl';
  enabledField: 'whatsappBannerEnabled' | 'instagramBannerEnabled' | 'youtubeBannerEnabled';
  defaultBg: string;
}[] = [
  {
    key: 'whatsapp',
    title: 'WhatsApp Banner',
    badge: 'FOR DAILY UPDATES',
    headlineTop: 'JOIN OUR OFFICIAL',
    headlineBottom: 'WHATSAPP CHANNEL',
    gradient: 'from-[#041f18]/95 via-[#064e3b]/80 to-[#16a34a]/45',
    badgeColor: 'bg-emerald-500/20 text-emerald-300 border-emerald-400/40',
    accentBorder: 'border-emerald-400/40',
    urlField: 'whatsappBannerUrl',
    enabledField: 'whatsappBannerEnabled',
    defaultBg: getDefaultModeImage('Clash Squad'),
  },
  {
    key: 'instagram',
    title: 'Instagram Banner',
    badge: 'DAILY HIGHLIGHTS & CLIPS',
    headlineTop: 'FOLLOW OUR',
    headlineBottom: 'INSTAGRAM PAGE',
    gradient: 'from-[#1f0826]/95 via-[#581c87]/80 to-[#db2777]/45',
    badgeColor: 'bg-pink-500/20 text-pink-200 border-pink-400/40',
    accentBorder: 'border-pink-400/40',
    urlField: 'instagramBannerUrl',
    enabledField: 'instagramBannerEnabled',
    defaultBg: getDefaultModeImage('CS Headshot'),
  },
  {
    key: 'youtube',
    title: 'YouTube Banner',
    badge: 'OFFICIAL STREAMS',
    headlineTop: 'SUBSCRIBE OUR',
    headlineBottom: 'YOUTUBE CHANNEL',
    gradient: 'from-[#23070b]/95 via-[#7f1d1d]/80 to-[#dc2626]/45',
    badgeColor: 'bg-red-500/20 text-red-200 border-red-400/40',
    accentBorder: 'border-red-400/40',
    urlField: 'youtubeBannerUrl',
    enabledField: 'youtubeBannerEnabled',
    defaultBg: getDefaultModeImage('Full Map'),
  },
];

export function SocialMediaBannerManager({
  setDraft,
  setSetDraft,
  upiDraft,
  paySet,
  showToast,
}: SocialMediaBannerManagerProps) {
  const [stagedUrls, setStagedUrls] = useState<Partial<Record<PlatformKey, string>>>({});
  const [busyKey, setBusyKey] = useState<PlatformKey | null>(null);

  const logoSrc = setDraft.logoUrl || DEFAULT_LOGO_URL;
  const appLabel = setDraft.appName || 'AG BATTLE';

  const persistDraft = async (next: PublicSettings, toastMessage: string) => {
    setSetDraft(next);
    await saveAppSettings(next, { upi: upiDraft.trim() || paySet.upi });
    showToast(toastMessage);
  };

  return (
    <section className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-extrabold text-white">Social Media Banner Management</h2>
          <p className="text-xs text-[#94a3b8] mt-0.5">
            Customize only each platform&apos;s background image &amp; visibility. All AG BATTLE logos, platform icons, headings, and carousel layout stay intact.
          </p>
        </div>
        <span className="px-2.5 py-1 rounded-lg bg-[#101e42] border border-[#233a73] text-[10px] font-bold text-[#38bdf8]">
          JPG · JPEG · PNG · WEBP
        </span>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {PLATFORM_CARDS.map((card) => {
          const savedUrl = (setDraft[card.urlField] || '').trim();
          const stagedUrl = stagedUrls[card.key];
          const effectivePreview = stagedUrl || savedUrl || card.defaultBg;
          const isEnabled = setDraft[card.enabledField] !== false;
          const isBusy = busyKey === card.key;

          return (
            <div
              key={card.key}
              className="rounded-2xl border border-[#1a2e5a] bg-[#081024] p-4 flex flex-col justify-between gap-3"
            >
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-extrabold text-white">{card.title}</h3>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={async () => {
                      setBusyKey(card.key);
                      try {
                        const nextEnabled = !isEnabled;
                        const next = { ...setDraft, [card.enabledField]: nextEnabled };
                        await persistDraft(
                          next,
                          `${card.title} ${nextEnabled ? 'enabled' : 'disabled'} on Home Screen`
                        );
                      } catch (err) {
                        showToast(err instanceof Error ? err.message : 'Failed to toggle banner');
                      } finally {
                        setBusyKey(null);
                      }
                    }}
                    className={`px-2.5 py-1 rounded-lg text-[10px] font-extrabold uppercase border transition-colors ${
                      isEnabled
                        ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                        : 'bg-slate-800 border-slate-700 text-slate-400'
                    }`}
                  >
                    {isEnabled ? 'Enabled' : 'Disabled'}
                  </button>
                </div>

                {/* Live Home Carousel Miniature Preview */}
                <div className="relative w-full h-32 rounded-xl overflow-hidden border border-[#22396e] bg-[#0b132b]">
                  <img
                    src={effectivePreview}
                    alt={`${card.title} preview`}
                    className="w-full h-full object-cover scale-105"
                  />
                  <div
                    className={`absolute inset-0 bg-gradient-to-r ${card.gradient} px-3 flex items-center justify-between gap-2`}
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <span
                        className={`inline-block px-1.5 py-0.5 rounded border text-[8px] font-black tracking-widest uppercase ${card.badgeColor}`}
                      >
                        {card.badge}
                      </span>
                      <div className="leading-none">
                        <p className="text-[11px] font-black text-white uppercase truncate">
                          {card.headlineTop}
                        </p>
                        <p className="text-sm font-black text-white uppercase truncate mt-0.5">
                          {card.headlineBottom}
                        </p>
                      </div>
                    </div>
                    <div className="relative shrink-0">
                      <img
                        src={logoSrc}
                        alt={appLabel}
                        className={`w-10 h-10 rounded-full object-cover border-2 ${card.accentBorder}`}
                      />
                      <span
                        className={`absolute -bottom-1 -right-1 w-5 h-5 rounded-full flex items-center justify-center border border-white/25 ${
                          card.key === 'whatsapp'
                            ? 'bg-emerald-500 text-white'
                            : card.key === 'instagram'
                            ? 'bg-pink-600 text-white'
                            : 'bg-red-600 text-white'
                        }`}
                      >
                        {card.key === 'whatsapp' ? (
                          <MessageCircle className="w-2.5 h-2.5" />
                        ) : card.key === 'instagram' ? (
                          <Eye className="w-2.5 h-2.5" />
                        ) : (
                          <ImageIcon className="w-2.5 h-2.5" />
                        )}
                      </span>
                    </div>
                  </div>
                  {stagedUrl ? (
                    <span className="absolute top-1.5 right-1.5 px-1.5 py-0.5 rounded bg-amber-500 text-slate-950 text-[9px] font-black uppercase">
                      Preview · Unsaved
                    </span>
                  ) : null}
                </div>

                <label className="flex items-center justify-center gap-2 h-10 rounded-xl border border-dashed border-[#2b457a] bg-[#0b1530] hover:bg-[#112147] cursor-pointer text-xs font-bold text-[#cbd5e1] transition-colors">
                  <Upload className="w-3.5 h-3.5 text-[#38bdf8]" />
                  <span>{savedUrl ? 'Replace Banner Image' : 'Upload Banner Image'}</span>
                  <input
                    type="file"
                    accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
                    disabled={isBusy}
                    className="hidden"
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      if (!file) return;
                      setBusyKey(card.key);
                      try {
                        const cropped = await readCroppedImage(file, 960, 380);
                        setStagedUrls((prev) => ({ ...prev, [card.key]: cropped }));
                        showToast(`${card.title} preview ready — click Save Banner`);
                      } catch (err) {
                        showToast(err instanceof Error ? err.message : 'Invalid banner image');
                      } finally {
                        setBusyKey(null);
                      }
                    }}
                  />
                </label>
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={isBusy || !stagedUrl}
                  onClick={async () => {
                    if (!stagedUrl) return;
                    setBusyKey(card.key);
                    try {
                      const next = { ...setDraft, [card.urlField]: stagedUrl };
                      await persistDraft(next, `${card.title} saved and published live`);
                      setStagedUrls((prev) => {
                        const copy = { ...prev };
                        delete copy[card.key];
                        return copy;
                      });
                    } catch (err) {
                      showToast(err instanceof Error ? err.message : 'Could not save banner');
                    } finally {
                      setBusyKey(null);
                    }
                  }}
                  className={`ag-btn sm flex-1 ${!stagedUrl ? 'opacity-50 cursor-not-allowed' : ''}`}
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{isBusy ? 'Saving...' : 'Save Banner'}</span>
                </button>
                <button
                  type="button"
                  disabled={isBusy || (!savedUrl && !stagedUrl)}
                  onClick={async () => {
                    setStagedUrls((prev) => {
                      const copy = { ...prev };
                      delete copy[card.key];
                      return copy;
                    });
                    if (!savedUrl) return;
                    setBusyKey(card.key);
                    try {
                      const next = { ...setDraft, [card.urlField]: '' };
                      await persistDraft(next, `${card.title} restored to default`);
                    } catch (err) {
                      showToast(err instanceof Error ? err.message : 'Could not restore default');
                    } finally {
                      setBusyKey(null);
                    }
                  }}
                  className="ag-btn sm ghost"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Restore Default</span>
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

interface AdminBannerManagerProps {
  setDraft: PublicSettings;
  setSetDraft: React.Dispatch<React.SetStateAction<PublicSettings>>;
  upiDraft: string;
  paySet: PaymentSettings;
  modeBannersRaw: Record<string, ModeBanner>;
  tournaments: Tournament[];
  showToast: (msg: string) => void;
}

export function AdminBannerManager({
  setDraft,
  setSetDraft,
  upiDraft,
  paySet,
  modeBannersRaw,
  tournaments,
  showToast,
}: AdminBannerManagerProps) {
  const [selectedMode, setSelectedMode] = useState<TournamentMode>('Full Map');
  const [stagedModeCard, setStagedModeCard] = useState<Record<string, string>>({});
  const [stagedModeMatch, setStagedModeMatch] = useState<Record<string, string>>({});
  const [busyModeSlot, setBusyModeSlot] = useState<string | null>(null);

  const [selectedTournamentId, setSelectedTournamentId] = useState<string>('');
  const [stagedTourCard, setStagedTourCard] = useState<Record<string, string>>({});
  const [stagedTourMatch, setStagedTourMatch] = useState<Record<string, string>>({});
  const [busyTourSlot, setBusyTourSlot] = useState<string | null>(null);

  const activeModeDoc =
    modeBannersRaw[selectedMode] || modeBannersRaw[modeToBannerId(selectedMode)];
  const currentModeCard = (activeModeDoc?.card_image_url ?? activeModeDoc?.imageUrl ?? '').trim();
  const currentModeMatch = (activeModeDoc?.match_banner_url ?? '').trim();

  const effectiveTournament =
    tournaments.find((t) => t.id === selectedTournamentId) || tournaments[0] || null;
  const currentTourCard = (effectiveTournament?.card_image_url ?? '').trim();
  const currentTourMatch = (
    effectiveTournament?.match_banner_url ??
    effectiveTournament?.banner ??
    ''
  ).trim();

  return (
    <main className="space-y-6">
      <SocialMediaBannerManager
        setDraft={setDraft}
        setSetDraft={setSetDraft}
        upiDraft={upiDraft}
        paySet={paySet}
        showToast={showToast}
      />

      {/* TOURNAMENT IMAGE MANAGEMENT */}
      <section className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-5 space-y-5">
        <div>
          <h2 className="text-base font-extrabold text-white">Tournament Image Management</h2>
          <p className="text-xs text-[#94a3b8] mt-0.5">
            Outer Card Images (Home Screen Featured Tournaments grid) and Inner Match Banners (Tournament Details screen) are stored independently. Updating one never alters the other.
          </p>
        </div>

        {/* 1. MODE-LEVEL SEPARATE CARD & MATCH BANNER */}
        <div className="rounded-2xl border border-[#1a2e5a] bg-[#081024] p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-extrabold text-white">
                Mode Card &amp; Match Banner Defaults
              </h3>
              <p className="text-[11px] text-[#94a3b8]">
                Applies across the selected mode unless overridden on a specific tournament below.
              </p>
            </div>
            <select
              className="ag-input w-56 text-xs font-bold"
              style={{ marginTop: 0 }}
              value={selectedMode}
              onChange={(e) => setSelectedMode(e.target.value as TournamentMode)}
            >
              {TOURNAMENT_MODES.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Slot 1: Outer Card Image */}
            <div className="rounded-xl border border-[#1d315c] bg-[#0b1530] p-4 space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <span className="text-[10px] font-extrabold uppercase tracking-wider text-[#38bdf8]">
                    Outer Image · Home Screen Card
                  </span>
                  <h4 className="text-sm font-extrabold text-white">Tournament Card Image</h4>
                </div>
                <span className="text-[10px] font-mono text-[#7d8db0]">1:1 Square</span>
              </div>

              <div className="relative w-36 h-36 mx-auto rounded-xl overflow-hidden border border-[#243d75] bg-[#060a14]">
                <img
                  src={stagedModeCard[selectedMode] || currentModeCard || getDefaultModeImage(selectedMode)}
                  alt={`${selectedMode} card`}
                  className="w-full h-full object-cover"
                />
                {stagedModeCard[selectedMode] ? (
                  <span className="absolute top-1.5 right-1.5 px-1.5 py-0.5 rounded bg-amber-500 text-slate-950 text-[9px] font-black uppercase">
                    Preview
                  </span>
                ) : null}
              </div>

              <label className="flex items-center justify-center gap-2 h-9 rounded-xl border border-dashed border-[#2b457a] bg-[#081024] hover:bg-[#112147] cursor-pointer text-xs font-bold text-[#cbd5e1]">
                <Upload className="w-3.5 h-3.5 text-[#38bdf8]" />
                <span>{currentModeCard ? 'Replace Card Image' : 'Upload Card Image'}</span>
                <input
                  type="file"
                  accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
                  className="hidden"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    if (!file) return;
                    try {
                      const cropped = await readCroppedImage(file, 520, 520);
                      setStagedModeCard((p) => ({ ...p, [selectedMode]: cropped }));
                      showToast(`${selectedMode} card preview ready — click Save`);
                    } catch (err) {
                      showToast(err instanceof Error ? err.message : 'Invalid card image');
                    }
                  }}
                />
              </label>

              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={!stagedModeCard[selectedMode] || busyModeSlot === `${selectedMode}:card`}
                  onClick={async () => {
                    const url = stagedModeCard[selectedMode];
                    if (!url) return;
                    setBusyModeSlot(`${selectedMode}:card`);
                    try {
                      await saveModeBannerImage(selectedMode, 'card', url);
                      setStagedModeCard((p) => {
                        const copy = { ...p };
                        delete copy[selectedMode];
                        return copy;
                      });
                      showToast(`${selectedMode} Tournament Card Image saved`);
                    } finally {
                      setBusyModeSlot(null);
                    }
                  }}
                  className={`ag-btn sm flex-1 ${!stagedModeCard[selectedMode] ? 'opacity-50' : ''}`}
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>Save Card Image</span>
                </button>
                <button
                  type="button"
                  disabled={(!currentModeCard && !stagedModeCard[selectedMode]) || busyModeSlot === `${selectedMode}:card`}
                  onClick={async () => {
                    setStagedModeCard((p) => {
                      const copy = { ...p };
                      delete copy[selectedMode];
                      return copy;
                    });
                    if (!currentModeCard) return;
                    setBusyModeSlot(`${selectedMode}:card`);
                    try {
                      await restoreModeBannerDefault(selectedMode, 'card');
                      showToast(`${selectedMode} card restored to default`);
                    } finally {
                      setBusyModeSlot(null);
                    }
                  }}
                  className="ag-btn sm ghost"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Restore Default</span>
                </button>
              </div>
            </div>

            {/* Slot 2: Inner Match Banner */}
            <div className="rounded-xl border border-[#1d315c] bg-[#0b1530] p-4 space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <span className="text-[10px] font-extrabold uppercase tracking-wider text-amber-400">
                    Inner Banner · Match Details Screen
                  </span>
                  <h4 className="text-sm font-extrabold text-white">Tournament Match Banner</h4>
                </div>
                <span className="text-[10px] font-mono text-[#7d8db0]">Wide 16:7</span>
              </div>

              <div className="relative w-full h-36 rounded-xl overflow-hidden border border-[#243d75] bg-[#060a14]">
                <img
                  src={
                    stagedModeMatch[selectedMode] ||
                    currentModeMatch ||
                    getDefaultMatchBannerImage(selectedMode)
                  }
                  alt={`${selectedMode} match banner`}
                  className="w-full h-full object-cover"
                />
                {stagedModeMatch[selectedMode] ? (
                  <span className="absolute top-1.5 right-1.5 px-1.5 py-0.5 rounded bg-amber-500 text-slate-950 text-[9px] font-black uppercase">
                    Preview
                  </span>
                ) : null}
              </div>

              <label className="flex items-center justify-center gap-2 h-9 rounded-xl border border-dashed border-[#2b457a] bg-[#081024] hover:bg-[#112147] cursor-pointer text-xs font-bold text-[#cbd5e1]">
                <Upload className="w-3.5 h-3.5 text-amber-400" />
                <span>{currentModeMatch ? 'Replace Match Banner' : 'Upload Match Banner'}</span>
                <input
                  type="file"
                  accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
                  className="hidden"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    if (!file) return;
                    try {
                      const cropped = await readCroppedImage(file, 960, 420);
                      setStagedModeMatch((p) => ({ ...p, [selectedMode]: cropped }));
                      showToast(`${selectedMode} match banner preview ready — click Save`);
                    } catch (err) {
                      showToast(err instanceof Error ? err.message : 'Invalid match banner');
                    }
                  }}
                />
              </label>

              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={!stagedModeMatch[selectedMode] || busyModeSlot === `${selectedMode}:match`}
                  onClick={async () => {
                    const url = stagedModeMatch[selectedMode];
                    if (!url) return;
                    setBusyModeSlot(`${selectedMode}:match`);
                    try {
                      await saveModeBannerImage(selectedMode, 'match', url);
                      setStagedModeMatch((p) => {
                        const copy = { ...p };
                        delete copy[selectedMode];
                        return copy;
                      });
                      showToast(`${selectedMode} Match Banner saved`);
                    } finally {
                      setBusyModeSlot(null);
                    }
                  }}
                  className={`ag-btn sm flex-1 ${!stagedModeMatch[selectedMode] ? 'opacity-50' : ''}`}
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>Save Match Banner</span>
                </button>
                <button
                  type="button"
                  disabled={(!currentModeMatch && !stagedModeMatch[selectedMode]) || busyModeSlot === `${selectedMode}:match`}
                  onClick={async () => {
                    setStagedModeMatch((p) => {
                      const copy = { ...p };
                      delete copy[selectedMode];
                      return copy;
                    });
                    if (!currentModeMatch) return;
                    setBusyModeSlot(`${selectedMode}:match`);
                    try {
                      await restoreModeBannerDefault(selectedMode, 'match');
                      showToast(`${selectedMode} match banner restored to default`);
                    } finally {
                      setBusyModeSlot(null);
                    }
                  }}
                  className="ag-btn sm ghost"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Restore Default</span>
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* 2. PER-TOURNAMENT SEPARATE OVERRIDES */}
        {effectiveTournament ? (
          <div className="rounded-2xl border border-[#1a2e5a] bg-[#081024] p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-extrabold text-white">
                  Per-Tournament Card &amp; Match Banner Override
                </h3>
                <p className="text-[11px] text-[#94a3b8]">
                  Optionally override Card Image or Inner Match Banner for an individual tournament.
                </p>
              </div>
              <select
                className="ag-input w-72 text-xs font-bold"
                style={{ marginTop: 0 }}
                value={effectiveTournament.id}
                onChange={(e) => setSelectedTournamentId(e.target.value)}
              >
                {tournaments.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.title} ({t.mode} · {t.status.toUpperCase()})
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="rounded-xl border border-[#1d315c] bg-[#0b1530] p-4 space-y-3">
                <span className="text-[10px] font-extrabold uppercase tracking-wider text-[#38bdf8]">
                  Tournament Card Image (Outer)
                </span>
                <div className="relative w-32 h-32 mx-auto rounded-xl overflow-hidden border border-[#243d75] bg-[#060a14]">
                  <img
                    src={
                      stagedTourCard[effectiveTournament.id] ||
                      currentTourCard ||
                      getDefaultModeImage(effectiveTournament.mode)
                    }
                    alt={effectiveTournament.title}
                    className="w-full h-full object-cover"
                  />
                </div>
                <label className="flex items-center justify-center gap-2 h-9 rounded-xl border border-dashed border-[#2b457a] bg-[#081024] hover:bg-[#112147] cursor-pointer text-xs font-bold text-[#cbd5e1]">
                  <Upload className="w-3.5 h-3.5 text-[#38bdf8]" />
                  <span>{currentTourCard ? 'Replace Card Image' : 'Upload Card Image'}</span>
                  <input
                    type="file"
                    accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
                    className="hidden"
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      if (!file) return;
                      const cropped = await readCroppedImage(file, 520, 520);
                      setStagedTourCard((p) => ({ ...p, [effectiveTournament.id]: cropped }));
                      showToast('Tournament card preview ready — click Save');
                    }}
                  />
                </label>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={
                      !stagedTourCard[effectiveTournament.id] ||
                      busyTourSlot === `${effectiveTournament.id}:card`
                    }
                    onClick={async () => {
                      const url = stagedTourCard[effectiveTournament.id];
                      if (!url) return;
                      setBusyTourSlot(`${effectiveTournament.id}:card`);
                      try {
                        await saveTournamentImage(effectiveTournament.id, 'card', url);
                        setStagedTourCard((p) => {
                          const copy = { ...p };
                          delete copy[effectiveTournament.id];
                          return copy;
                        });
                        showToast('Tournament Card Image updated');
                      } finally {
                        setBusyTourSlot(null);
                      }
                    }}
                    className={`ag-btn sm flex-1 ${!stagedTourCard[effectiveTournament.id] ? 'opacity-50' : ''}`}
                  >
                    Save Card Image
                  </button>
                  <button
                    type="button"
                    disabled={!currentTourCard || busyTourSlot === `${effectiveTournament.id}:card`}
                    onClick={async () => {
                      setBusyTourSlot(`${effectiveTournament.id}:card`);
                      try {
                        await saveTournamentImage(effectiveTournament.id, 'card', '');
                        showToast('Tournament card restored to mode default');
                      } finally {
                        setBusyTourSlot(null);
                      }
                    }}
                    className="ag-btn sm ghost"
                  >
                    Restore Default
                  </button>
                </div>
              </div>

              <div className="rounded-xl border border-[#1d315c] bg-[#0b1530] p-4 space-y-3">
                <span className="text-[10px] font-extrabold uppercase tracking-wider text-amber-400">
                  Tournament Match Banner (Inner Details)
                </span>
                <div className="relative w-full h-32 rounded-xl overflow-hidden border border-[#243d75] bg-[#060a14]">
                  <img
                    src={
                      stagedTourMatch[effectiveTournament.id] ||
                      currentTourMatch ||
                      getDefaultMatchBannerImage(effectiveTournament.mode)
                    }
                    alt={`${effectiveTournament.title} banner`}
                    className="w-full h-full object-cover"
                  />
                </div>
                <label className="flex items-center justify-center gap-2 h-9 rounded-xl border border-dashed border-[#2b457a] bg-[#081024] hover:bg-[#112147] cursor-pointer text-xs font-bold text-[#cbd5e1]">
                  <Upload className="w-3.5 h-3.5 text-amber-400" />
                  <span>{currentTourMatch ? 'Replace Match Banner' : 'Upload Match Banner'}</span>
                  <input
                    type="file"
                    accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
                    className="hidden"
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      if (!file) return;
                      const cropped = await readCroppedImage(file, 960, 420);
                      setStagedTourMatch((p) => ({ ...p, [effectiveTournament.id]: cropped }));
                      showToast('Match banner preview ready — click Save');
                    }}
                  />
                </label>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={
                      !stagedTourMatch[effectiveTournament.id] ||
                      busyTourSlot === `${effectiveTournament.id}:match`
                    }
                    onClick={async () => {
                      const url = stagedTourMatch[effectiveTournament.id];
                      if (!url) return;
                      setBusyTourSlot(`${effectiveTournament.id}:match`);
                      try {
                        await saveTournamentImage(effectiveTournament.id, 'match', url);
                        setStagedTourMatch((p) => {
                          const copy = { ...p };
                          delete copy[effectiveTournament.id];
                          return copy;
                        });
                        showToast('Tournament Match Banner updated');
                      } finally {
                        setBusyTourSlot(null);
                      }
                    }}
                    className={`ag-btn sm flex-1 ${!stagedTourMatch[effectiveTournament.id] ? 'opacity-50' : ''}`}
                  >
                    Save Match Banner
                  </button>
                  <button
                    type="button"
                    disabled={!currentTourMatch || busyTourSlot === `${effectiveTournament.id}:match`}
                    onClick={async () => {
                      setBusyTourSlot(`${effectiveTournament.id}:match`);
                      try {
                        await saveTournamentImage(effectiveTournament.id, 'match', '');
                        showToast('Match banner restored to mode default');
                      } finally {
                        setBusyTourSlot(null);
                      }
                    }}
                    className="ag-btn sm ghost"
                  >
                    Restore Default
                  </button>
                </div>
              </div>
            </div>
          </div>
        ) : null}
      </section>
    </main>
  );
}
