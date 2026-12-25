import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  AppThemeMode,
  ResolvedAppTheme,
  THEME_STORAGE_KEY,
  applyThemeMode,
  getStoredThemeMode,
  isValidThemeMode,
  subscribeSystemThemeChanges,
} from './themeManager';

export type AppLanguage = 'en' | 'bn' | 'hi';

export const LANGUAGE_STORAGE_KEY = 'ag_battle_lang_v1';

export const LANGUAGE_OPTIONS: ReadonlyArray<{
  code: AppLanguage;
  nativeLabel: string;
  englishLabel: string;
}> = [
  { code: 'en', nativeLabel: 'English', englishLabel: 'English' },
  { code: 'bn', nativeLabel: 'বাংলা', englishLabel: 'Bengali' },
  { code: 'hi', nativeLabel: 'हिन्दी', englishLabel: 'Hindi' },
];

type TranslationDict = Record<string, string>;

const EN: TranslationDict = {
  'nav.home': 'Home',
  'nav.tournaments': 'Matches',
  'nav.rewards': 'Rewards',
  'nav.leaderboard': 'Rank',
  'nav.profile': 'Profile',
  'nav.earn': 'Earn',
  'nav.account': 'Account',
  'nav.matches': 'Matches',
  'settings.title': 'Appearance & Language',
  'settings.subtitle': 'Personalize display theme and app language',
  'theme.section': 'Theme Customization',
  'theme.light': 'Light Theme',
  'theme.lightDesc': 'Clean, bright interface with crisp dark text',
  'theme.dark': 'Dark Theme',
  'theme.darkDesc': 'Signature AG BATTLE deep esports navy',
  'theme.system': 'System Default',
  'theme.systemDesc': 'Automatically follows your device appearance',
  'theme.amoled': 'AMOLED Black',
  'theme.amoledDesc': 'Pure pitch-black canvas for OLED battery savings',
  'theme.active': 'Active',
  'theme.previewTitle': 'Live Theme Preview',
  'theme.previewSub': 'Squad · Bermuda · Prize Pool 500 AG',
  'theme.previewCta': 'Join Match',
  'theme.savedToast': 'Theme updated',
  'lang.section': 'App Language',
  'lang.savedToast': 'Language updated',
  'lang.note': 'Player names, tournament titles, and IDs stay in their original text.',
  'account.sectionAccount': 'ACCOUNT',
  'account.sectionPreferences': 'PREFERENCES',
  'account.sectionSupport': 'SUPPORT & LEGAL',
  'account.myProfile': 'My Profile',
  'account.myWallet': 'My Wallet',
  'account.myStats': 'My Statistics',
  'account.tournamentHistory': 'Tournament History',
  'account.topPlayers': 'Top Players',
  'account.referEarn': 'Refer & Earn',
  'account.announcement': 'Announcement',
  'account.importanceNotice': 'Importance Notice',
  'account.contactUs': 'Contact Us',
  'account.faq': 'FAQ',
  'account.aboutUs': 'About Us',
  'account.privacyPolicy': 'Privacy Policy',
  'account.terms': 'Terms & Conditions',
  'account.deleteAccount': 'Delete Account',
  'account.logout': 'Logout',
  'common.back': 'Back',
  'common.save': 'Save',
  'common.cancel': 'Cancel',
  'common.copy': 'Copy',
  'common.copied': 'Copied',
  'common.loading': 'Loading...',
  'common.loadMore': 'Load More',
  'common.all': 'All',
  'common.refresh': 'Refresh',
  'common.verified': 'Verified',
  'wallet.title': 'My Wallet',
  'wallet.available': 'Available AG Coins',
  'wallet.totalEarned': 'Total Earned',
  'wallet.totalSpent': 'Total Spent',
  'wallet.pendingRewards': 'Pending Rewards',
  'wallet.withdraw': 'Withdraw Win Coins',
  'wallet.transactions': 'Transactions & Coin Sources',
  'wallet.history': 'Wallet History',
  'wallet.topEarners': 'Top Earners',
  'wallet.withdrawals': 'Withdraw',
  'wallet.filterAll': 'All History',
  'wallet.filterAds': 'Rewarded Ads',
  'wallet.filterTournaments': 'Tournament Rewards',
  'wallet.filterDaily': 'Daily Rewards',
  'wallet.filterPromo': 'Promo / Referral',
  'wallet.filterAdmin': 'Admin Adjustments',
  'wallet.filterEntry': 'Entry & Refunds',
  'wallet.filterDeposits': 'UPI Deposits',
  'wallet.filterWithdrawals': 'Withdrawals',
  'wallet.noTransactions': 'No matching transactions found.',
  'wallet.txId': 'Tx ID',
  'lb.title': 'LEADERBOARD',
  'lb.subtitle': 'Live Player Rankings & Verified Stats',
  'lb.overall': 'Overall',
  'lb.weekly': 'Weekly',
  'lb.monthly': 'Monthly',
  'lb.tournament': 'Tournament',
  'lb.top10': 'Top 10',
  'lb.top50': 'Top 50',
  'lb.top100': 'Top 100',
  'lb.rank': 'Rank',
  'lb.player': 'Player',
  'lb.earning': 'Earning',
  'lb.empty': 'No leaderboard records yet. Play matches and claim rewards to climb!',
  'lb.viewProfile': 'Player Summary',
  'lb.selectTournament': 'Select Tournament',
  'notif.title': 'Notification Center',
  'notif.unread': 'unread',
  'notif.allCaughtUp': 'All caught up',
  'notif.markAll': 'Mark all',
  'notif.clear': 'Clear',
  'notif.all': 'All',
  'notif.tournament': 'Tournament',
  'notif.room': 'Room ID & Pass',
  'notif.results': 'Results',
  'notif.coins': 'AG Coins',
  'notif.ads': 'Rewarded Ads',
  'notif.announcements': 'Announcements',
  'notif.updates': 'App Updates',
  'notif.security': 'Security',
  'notif.empty': 'No notifications yet',
  'profile.title': 'Update Profile',
  'profile.customization': 'Profile Customization',
  'profile.preview': 'Live Profile Preview',
  'profile.avatar': 'Custom Avatar',
  'profile.changeAvatar': 'Upload Photo',
  'profile.removeAvatar': 'Remove',
  'profile.bio': 'Player Bio',
  'profile.bioPlaceholder': 'Tell other players about your role or squad...',
  'profile.frame': 'Avatar Frame',
  'profile.playerTitle': 'Player Title',
  'profile.badges': 'Achievement Badges',
  'profile.level': 'Level',
  'profile.memberSince': 'Member since',
  'profile.save': 'Save Profile',
  'profile.saving': 'Saving...',
  'profile.statsLocked': 'UID, verified badge, match stats, and wallet balance are managed by AG BATTLE.',
  'history.title': 'Tournament History',
  'history.all': 'All',
  'history.completed': 'Completed',
  'history.upcoming': 'Upcoming',
  'history.ongoing': 'Ongoing',
  'history.cancelled': 'Cancelled',
  'history.joined': 'Joined',
  'history.wins': 'Wins',
  'history.matches': 'Matches',
  'history.kills': 'Kills',
  'history.avgPlace': 'Avg Rank',
  'history.rewards': 'Rewards',
  'history.empty': 'No tournaments found for this filter yet.',
};

const BN: TranslationDict = {
  ...EN,
  'nav.home': 'হোম',
  'nav.tournaments': 'ম্যাচ',
  'nav.rewards': 'রিওয়ার্ড',
  'nav.leaderboard': 'র‍্যাংক',
  'nav.profile': 'প্রোফাইল',
  'nav.earn': 'আর্ন',
  'nav.account': 'অ্যাকাউন্ট',
  'nav.matches': 'ম্যাচ',
  'settings.title': 'থিম ও ভাষা',
  'settings.subtitle': 'অ্যাপের থিম এবং ভাষা আপনার মতো সাজান',
  'theme.section': 'থিম কাস্টমাইজেশন',
  'theme.light': 'লাইট থিম',
  'theme.lightDesc': 'পরিষ্কার উজ্জ্বল ইন্টারফেস ও স্পষ্ট গাঢ় লেখা',
  'theme.dark': 'ডার্ক থিম',
  'theme.darkDesc': 'AG BATTLE-এর প্রিমিয়াম ই-স্পোর্টস ডার্ক লুক',
  'theme.system': 'সিস্টেম ডিফল্ট',
  'theme.systemDesc': 'ফোনের লাইট বা ডার্ক মোড স্বয়ংক্রিয়ভাবে অনুসরণ করবে',
  'theme.amoled': 'অ্যামোলেড ব্ল্যাক',
  'theme.amoledDesc': 'OLED স্ক্রিনে ব্যাটারি বাঁচাতে পিওর কালো ব্যাকগ্রাউন্ড',
  'theme.active': 'সক্রিয়',
  'theme.previewTitle': 'লাইভ থিম প্রিভিউ',
  'theme.previewSub': 'স্কোয়াড · বারমুডা · প্রাইজ পুল 500 AG',
  'theme.previewCta': 'ম্যাচে যোগ দিন',
  'theme.savedToast': 'থিম আপডেট হয়েছে',
  'lang.section': 'অ্যাপের ভাষা',
  'lang.savedToast': 'ভাষা পরিবর্তন হয়েছে',
  'lang.note': 'খেলোয়াড়ের নাম, টুর্নামেন্টের নাম ও আইডি অপরিবর্তিত থাকবে।',
  'account.sectionAccount': 'অ্যাকাউন্ট',
  'account.sectionPreferences': 'পছন্দসমূহ',
  'account.sectionSupport': 'সাপোর্ট ও নীতিমালা',
  'account.myProfile': 'আমার প্রোফাইল',
  'account.myWallet': 'আমার ওয়ালেট',
  'account.myStats': 'আমার পরিসংখ্যান',
  'account.tournamentHistory': 'টুর্নামেন্ট ইতিহাস',
  'account.topPlayers': 'সেরা খেলোয়াড়',
  'account.referEarn': 'রেফার ও আয়',
  'account.announcement': 'ঘোষণা',
  'account.importanceNotice': 'গুরুত্বপূর্ণ নোটিশ',
  'account.contactUs': 'যোগাযোগ করুন',
  'account.faq': 'প্রশ্নোত্তর',
  'account.aboutUs': 'আমাদের সম্পর্কে',
  'account.privacyPolicy': 'গোপনীয়তা নীতি',
  'account.terms': 'শর্তাবলী',
  'account.deleteAccount': 'অ্যাকাউন্ট মুছুন',
  'account.logout': 'লগআউট',
  'common.back': 'পিছনে',
  'common.save': 'সংরক্ষণ',
  'common.cancel': 'বাতিল',
  'common.copy': 'কপি',
  'common.copied': 'কপি হয়েছে',
  'common.loading': 'লোড হচ্ছে...',
  'common.loadMore': 'আরও দেখুন',
  'common.all': 'সব',
  'common.refresh': 'রিফ্রেশ',
  'common.verified': 'ভেরিফায়েড',
  'wallet.title': 'আমার ওয়ালেট',
  'wallet.available': 'উপলব্ধ AG কয়েন',
  'wallet.totalEarned': 'মোট আয়',
  'wallet.totalSpent': 'মোট খরচ',
  'wallet.pendingRewards': 'পেন্ডিং রিওয়ার্ড',
  'wallet.withdraw': 'উইন কয়েন তুলুন',
  'wallet.transactions': 'লেনদেন ও কয়েনের উৎস',
  'wallet.history': 'ওয়ালেট ইতিহাস',
  'wallet.topEarners': 'সেরা আয়কারী',
  'wallet.withdrawals': 'উইথড্র',
  'wallet.filterAll': 'সব ইতিহাস',
  'wallet.filterAds': 'রিওয়ার্ডেড অ্যাড',
  'wallet.filterTournaments': 'টুর্নামেন্ট রিওয়ার্ড',
  'wallet.filterDaily': 'ডেইলি রিওয়ার্ড',
  'wallet.filterPromo': 'প্রোমো / রেফারেল',
  'wallet.filterAdmin': 'অ্যাডমিন সমন্বয়',
  'wallet.filterEntry': 'এন্ট্রি ও রিফান্ড',
  'wallet.filterDeposits': 'UPI ডিপোজিট',
  'wallet.filterWithdrawals': 'উইথড্রয়াল',
  'wallet.noTransactions': 'এই ফিল্টারে কোনো লেনদেন নেই।',
  'wallet.txId': 'লেনদেন আইডি',
  'lb.title': 'লিডারবোর্ড',
  'lb.subtitle': 'লাইভ র‍্যাংকিং ও ভেরিফায়েড পরিসংখ্যান',
  'lb.overall': 'সামগ্রিক',
  'lb.weekly': 'সাপ্তাহিক',
  'lb.monthly': 'মাসিক',
  'lb.tournament': 'টুর্নামেন্ট',
  'lb.top10': 'সেরা ১০',
  'lb.top50': 'সেরা ৫০',
  'lb.top100': 'সেরা ১০০',
  'lb.rank': 'র‍্যাংক',
  'lb.player': 'খেলোয়াড়',
  'lb.earning': 'আয়',
  'lb.empty': 'এখনো কোনো লিডারবোর্ড রেকর্ড নেই। ম্যাচ খেলে র‍্যাংকে উঠুন!',
  'lb.viewProfile': 'খেলোয়াড়ের সারসংক্ষেপ',
  'lb.selectTournament': 'টুর্নামেন্ট নির্বাচন করুন',
  'notif.title': 'নোটিফিকেশন সেন্টার',
  'notif.unread': 'অপঠিত',
  'notif.allCaughtUp': 'সব পড়া হয়েছে',
  'notif.markAll': 'সব পড়া হয়েছে চিহ্নিত',
  'notif.clear': 'মুছুন',
  'notif.all': 'সব',
  'notif.tournament': 'টুর্নামেন্ট',
  'notif.room': 'রুম আইডি ও পাস',
  'notif.results': 'ফলাফল',
  'notif.coins': 'AG কয়েন',
  'notif.ads': 'রিওয়ার্ডেড অ্যাড',
  'notif.announcements': 'ঘোষণা',
  'notif.updates': 'অ্যাপ আপডেট',
  'notif.security': 'সিকিউরিটি',
  'notif.empty': 'এখনো কোনো নোটিফিকেশন নেই',
  'profile.title': 'প্রোফাইল আপডেট',
  'profile.customization': 'প্রোফাইল কাস্টমাইজেশন',
  'profile.preview': 'লাইভ প্রোফাইল প্রিভিউ',
  'profile.avatar': 'কাস্টম ছবি',
  'profile.changeAvatar': 'ছবি আপলোড',
  'profile.removeAvatar': 'মুছে ফেলুন',
  'profile.bio': 'প্লেয়ার বায়ো',
  'profile.bioPlaceholder': 'আপনার রোল বা স্কোয়াড সম্পর্কে লিখুন...',
  'profile.frame': 'অ্যাভাটার ফ্রেম',
  'profile.playerTitle': 'প্লেয়ার টাইটেল',
  'profile.badges': 'অর্জন ব্যাজ',
  'profile.level': 'লেভেল',
  'profile.memberSince': 'সদস্য হয়েছেন',
  'profile.save': 'প্রোফাইল সেভ করুন',
  'profile.saving': 'সেভ হচ্ছে...',
  'profile.statsLocked': 'UID, ভেরিফায়েড ব্যাজ, ম্যাচ পরিসংখ্যান ও ওয়ালেট ব্যালেন্স AG BATTLE পরিচালনা করে।',
  'history.title': 'টুর্নামেন্ট ইতিহাস',
  'history.all': 'সব',
  'history.completed': 'সম্পন্ন',
  'history.upcoming': 'আসন্ন',
  'history.ongoing': 'চলমান',
  'history.cancelled': 'বাতিল',
  'history.joined': 'যোগ দেওয়া',
  'history.wins': 'জয়',
  'history.matches': 'ম্যাচ',
  'history.kills': 'কিল',
  'history.avgPlace': 'গড় র‍্যাংক',
  'history.rewards': 'রিওয়ার্ড',
  'history.empty': 'এই ফিল্টারে কোনো টুর্নামেন্ট পাওয়া যায়নি।',
};

const HI: TranslationDict = {
  ...EN,
  'nav.home': 'होम',
  'nav.tournaments': 'मैच',
  'nav.rewards': 'रिवॉर्ड',
  'nav.leaderboard': 'रैंक',
  'nav.profile': 'प्रोफ़ाइल',
  'nav.earn': 'कमाएँ',
  'nav.account': 'अकाउंट',
  'nav.matches': 'मैच',
  'settings.title': 'थीम और भाषा',
  'settings.subtitle': 'ऐप का थीम और भाषा अपनी पसंद से बदलें',
  'theme.section': 'थीम कस्टमाइजेशन',
  'theme.light': 'लाइट थीम',
  'theme.lightDesc': 'साफ़, उजला इंटरफ़ेस और स्पष्ट गहरा टेक्स्ट',
  'theme.dark': 'डार्क थीम',
  'theme.darkDesc': 'AG BATTLE का प्रीमियम ई-स्पोर्ट्स डार्क लुक',
  'theme.system': 'सिस्टम डिफ़ॉल्ट',
  'theme.systemDesc': 'फ़ोन की लाइट या डार्क सेटिंग अपने आप अपनाता है',
  'theme.amoled': 'AMOLED ब्लैक',
  'theme.amoledDesc': 'OLED बैटरी बचत के लिए शुद्ध काला बैकग्राउंड',
  'theme.active': 'सक्रिय',
  'theme.previewTitle': 'लाइव थीम प्रीव्यू',
  'theme.previewSub': 'स्क्वॉड · बरमूडा · प्राइज़ पूल 500 AG',
  'theme.previewCta': 'मैच जॉइन करें',
  'theme.savedToast': 'थीम अपडेट हो गई',
  'lang.section': 'ऐप की भाषा',
  'lang.savedToast': 'भाषा बदल गई',
  'lang.note': 'खिलाड़ियों के नाम, टूर्नामेंट नाम और आईडी मूल रूप में ही रहेंगे।',
  'account.sectionAccount': 'अकाउंट',
  'account.sectionPreferences': 'प्राथमिकताएँ',
  'account.sectionSupport': 'सपोर्ट और नियम',
  'account.myProfile': 'मेरी प्रोफ़ाइल',
  'account.myWallet': 'मेरा वॉलेट',
  'account.myStats': 'मेरे आँकड़े',
  'account.tournamentHistory': 'टूर्नामेंट इतिहास',
  'account.topPlayers': 'टॉप खिलाड़ी',
  'account.referEarn': 'रेफ़र और कमाएँ',
  'account.announcement': 'घोषणा',
  'account.importanceNotice': 'महत्वपूर्ण सूचना',
  'account.contactUs': 'संपर्क करें',
  'account.faq': 'सामान्य प्रश्न',
  'account.aboutUs': 'हमारे बारे में',
  'account.privacyPolicy': 'गोपनीयता नीति',
  'account.terms': 'नियम और शर्तें',
  'account.deleteAccount': 'अकाउंट हटाएँ',
  'account.logout': 'लॉगआउट',
  'common.back': 'वापस',
  'common.save': 'सेव करें',
  'common.cancel': 'रद्द करें',
  'common.copy': 'कॉपी',
  'common.copied': 'कॉपी हो गया',
  'common.loading': 'लोड हो रहा है...',
  'common.loadMore': 'और देखें',
  'common.all': 'सभी',
  'common.refresh': 'रिफ्रेश',
  'common.verified': 'वेरिफ़ाइड',
  'wallet.title': 'मेरा वॉलेट',
  'wallet.available': 'उपलब्ध AG कॉइन',
  'wallet.totalEarned': 'कुल कमाई',
  'wallet.totalSpent': 'कुल खर्च',
  'wallet.pendingRewards': 'पेंडिंग रिवॉर्ड',
  'wallet.withdraw': 'विन कॉइन निकालें',
  'wallet.transactions': 'लेन-देन और कॉइन स्रोत',
  'wallet.history': 'वॉलेट इतिहास',
  'wallet.topEarners': 'टॉप अर्नर',
  'wallet.withdrawals': 'विड्रॉ',
  'wallet.filterAll': 'सभी इतिहास',
  'wallet.filterAds': 'रिवॉर्डेड ऐड',
  'wallet.filterTournaments': 'टूर्नामेंट रिवॉर्ड',
  'wallet.filterDaily': 'डेली रिवॉर्ड',
  'wallet.filterPromo': 'प्रोमो / रेफ़रल',
  'wallet.filterAdmin': 'एडमिन समायोजन',
  'wallet.filterEntry': 'एंट्री और रिफ़ंड',
  'wallet.filterDeposits': 'UPI डिपॉज़िट',
  'wallet.filterWithdrawals': 'विड्रॉअल',
  'wallet.noTransactions': 'इस फ़िल्टर में कोई लेन-देन नहीं है।',
  'wallet.txId': 'लेन-देन आईडी',
  'lb.title': 'लीडरबोर्ड',
  'lb.subtitle': 'लाइव रैंकिंग और वेरिफ़ाइड आँकड़े',
  'lb.overall': 'कुल',
  'lb.weekly': 'साप्ताहिक',
  'lb.monthly': 'मासिक',
  'lb.tournament': 'टूर्नामेंट',
  'lb.top10': 'टॉप 10',
  'lb.top50': 'टॉप 50',
  'lb.top100': 'टॉप 100',
  'lb.rank': 'रैंक',
  'lb.player': 'खिलाड़ी',
  'lb.earning': 'कमाई',
  'lb.empty': 'अभी कोई लीडरबोर्ड रिकॉर्ड नहीं है। मैच खेलकर रैंक बढ़ाएँ!',
  'lb.viewProfile': 'खिलाड़ी सारांश',
  'lb.selectTournament': 'टूर्नामेंट चुनें',
  'notif.title': 'नोटिफ़िकेशन सेंटर',
  'notif.unread': 'अपठित',
  'notif.allCaughtUp': 'सब पढ़ लिया',
  'notif.markAll': 'सभी पढ़ा चिह्नित',
  'notif.clear': 'साफ़ करें',
  'notif.all': 'सभी',
  'notif.tournament': 'टूर्नामेंट',
  'notif.room': 'रूम आईडी व पास',
  'notif.results': 'परिणाम',
  'notif.coins': 'AG कॉइन',
  'notif.ads': 'रिवॉर्डेड ऐड',
  'notif.announcements': 'घोषणाएँ',
  'notif.updates': 'ऐप अपडेट',
  'notif.security': 'सुरक्षा',
  'notif.empty': 'अभी कोई नोटिफ़िकेशन नहीं है',
  'profile.title': 'प्रोफ़ाइल अपडेट',
  'profile.customization': 'प्रोफ़ाइल कस्टमाइज़ेशन',
  'profile.preview': 'लाइव प्रोफ़ाइल प्रीव्यू',
  'profile.avatar': 'कस्टम फ़ोटो',
  'profile.changeAvatar': 'फ़ोटो अपलोड',
  'profile.removeAvatar': 'हटाएँ',
  'profile.bio': 'प्लेयर बायो',
  'profile.bioPlaceholder': 'अपने रोल या स्क्वॉड के बारे में लिखें...',
  'profile.frame': 'अवतार फ़्रेम',
  'profile.playerTitle': 'प्लेयर टाइटल',
  'profile.badges': 'उपलब्धि बैज',
  'profile.level': 'लेवल',
  'profile.memberSince': 'सदस्य बने',
  'profile.save': 'प्रोफ़ाइल सेव करें',
  'profile.saving': 'सेव हो रहा है...',
  'profile.statsLocked': 'UID, वेरिफ़ाइड बैज, मैच आँकड़े और वॉलेट बैलेंस AG BATTLE द्वारा प्रबंधित हैं।',
  'history.title': 'टूर्नामेंट इतिहास',
  'history.all': 'सभी',
  'history.completed': 'पूर्ण',
  'history.upcoming': 'आगामी',
  'history.ongoing': 'चालू',
  'history.cancelled': 'रद्द',
  'history.joined': 'जॉइन किए',
  'history.wins': 'जीत',
  'history.matches': 'मैच',
  'history.kills': 'किल',
  'history.avgPlace': 'औसत रैंक',
  'history.rewards': 'रिवॉर्ड',
  'history.empty': 'इस फ़िल्टर के लिए कोई टूर्नामेंट नहीं मिला।',
};

const DICTS: Record<AppLanguage, TranslationDict> = { en: EN, bn: BN, hi: HI };

export function isValidLanguage(value: unknown): value is AppLanguage {
  return value === 'en' || value === 'bn' || value === 'hi';
}

export function getStoredLanguage(): AppLanguage {
  if (typeof window === 'undefined') return 'en';
  try {
    const raw = window.localStorage.getItem(LANGUAGE_STORAGE_KEY);
    if (isValidLanguage(raw)) return raw;
  } catch {
    // Ignore storage read errors.
  }
  return 'en';
}

export function saveLanguage(lang: AppLanguage): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LANGUAGE_STORAGE_KEY, lang);
  } catch {
    // Ignore storage errors.
  }
}

export function translate(lang: AppLanguage, key: string, fallback?: string): string {
  return DICTS[lang]?.[key] ?? EN[key] ?? fallback ?? key;
}

interface AppPreferencesContextValue {
  themeMode: AppThemeMode;
  resolvedTheme: ResolvedAppTheme;
  setThemeMode: (mode: AppThemeMode) => void;
  language: AppLanguage;
  setLanguage: (lang: AppLanguage) => void;
  t: (key: string, fallback?: string) => string;
}

const AppPreferencesContext = createContext<AppPreferencesContextValue>({
  themeMode: 'dark',
  resolvedTheme: 'dark',
  setThemeMode: () => {},
  language: 'en',
  setLanguage: () => {},
  t: (key, fallback) => EN[key] ?? fallback ?? key,
});

export function AppPreferencesProvider({ children }: { children: React.ReactNode }) {
  const [themeMode, setThemeModeState] = useState<AppThemeMode>(() => getStoredThemeMode());
  const [resolvedTheme, setResolvedTheme] = useState<ResolvedAppTheme>(() =>
    applyThemeMode(getStoredThemeMode(), { persist: false })
  );
  const [language, setLanguageState] = useState<AppLanguage>(() => getStoredLanguage());

  const setThemeMode = useCallback((mode: AppThemeMode) => {
    setThemeModeState(mode);
    const next = applyThemeMode(mode, { animate: true, persist: true });
    setResolvedTheme(next);
  }, []);

  const setLanguage = useCallback((lang: AppLanguage) => {
    setLanguageState(lang);
    saveLanguage(lang);
    if (typeof document !== 'undefined') {
      document.documentElement.lang = lang;
    }
  }, []);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.lang = language;
    }
  }, [language]);

  useEffect(() => {
    if (themeMode !== 'system') return undefined;
    return subscribeSystemThemeChanges((prefersDark) => {
      const next = applyThemeMode('system', {
        animate: true,
        persist: false,
        systemPrefersDark: prefersDark,
      });
      setResolvedTheme(next);
    });
  }, [themeMode]);

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === THEME_STORAGE_KEY && isValidThemeMode(event.newValue)) {
        setThemeModeState(event.newValue);
        setResolvedTheme(applyThemeMode(event.newValue, { animate: true, persist: false }));
      }
      if (event.key === LANGUAGE_STORAGE_KEY && isValidLanguage(event.newValue)) {
        setLanguageState(event.newValue);
        if (typeof document !== 'undefined') {
          document.documentElement.lang = event.newValue;
        }
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const t = useCallback((key: string, fallback?: string) => translate(language, key, fallback), [language]);

  const value = useMemo<AppPreferencesContextValue>(
    () => ({
      themeMode,
      resolvedTheme,
      setThemeMode,
      language,
      setLanguage,
      t,
    }),
    [themeMode, resolvedTheme, setThemeMode, language, setLanguage, t]
  );

  return (
    <AppPreferencesContext.Provider value={value}>{children}</AppPreferencesContext.Provider>
  );
}

export function useAppPreferences(): AppPreferencesContextValue {
  return useContext(AppPreferencesContext);
}
