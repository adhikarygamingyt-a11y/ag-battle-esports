import {
  createUserWithEmailAndPassword,
  deleteUser,
  EmailAuthProvider,
  reauthenticateWithCredential,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  updatePassword,
  updateProfile,
  User,
} from 'firebase/auth';
import { upsertUserInboxNotification } from './pushNotificationService';
import {
  ADMOB_PROD_APP_ID,
  ADMOB_PROD_REWARDED_UNIT_ID,
  isGoogleTestAdId,
} from '../utils/admobBridge';
import {
  ALLOWED_FRAME_IDS,
  ALLOWED_TITLE_IDS,
  isValidCustomPhotoUrl,
} from '../utils/profileCosmetics';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  increment,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { getDownloadURL, ref, uploadBytesResumable } from 'firebase/storage';
import {
  ADMIN_EMAIL,
  auth,
  db,
  DEFAULT_LOGO_URL,
  handleFirestoreError,
  OperationType,
  OWNER_EMAIL,
  storage,
} from '../firebase';
import {
  ApkPublishJobRecord,
  ApkReleaseRecord,
  ApkReleaseStorageProvider,
  ApkReleaseType,
  AuthMethod,
  PaymentRequest,
  PaymentSettings,
  PublicSettings,
  ReferralClaim,
  RewardLogType,
  SessionStatus,
  Tournament,
  TournamentCredentials,
  TournamentMatchType,
  TournamentMode,
  TournamentSlot,
  TournamentStatus,
  TournamentVersion,
  UserActivityEventType,
  UserProfile,
  WithdrawalMethod,
  WithdrawalRequest,
} from '../types/ag';
import {
  buildVersionedApkFileName,
  isValidApkDownloadTarget,
  normalizeApkVersionCode,
  sortApkReleasesChronological,
} from '../utils/apkVersionUtils';
import { makeRefCode, modeToBannerId } from '../utils/imageUtils';

export const DEFAULT_WHATSAPP_CHANNEL_URL =
  'https://whatsapp.com/channel/0029VbEtqRbD8SE7GLwJf43m';

const LEGACY_SHORT_RULES_PREFIX = '1. Join the room at least 10 minutes before match start time.';

export const DEFAULT_TOURNAMENT_RULES = `🏆 𝐀𝐆 𝐁𝐀𝐓𝐓𝐋𝐄 🇮🇳
🔥 OFFICIAL TOURNAMENT RULES 🔥

📌 1. Registration Rules

- 📝 All players must register before the deadline.
- 🎮 Correct in-game name (IGN) and UID must be submitted.
- 💰 Entry fee must be paid to confirm registration, if applicable.
- 🚫 No changes to registered players or teams after registration closes.

⚔️ 2. Fair Play Rules

- 🚫 Hacking, cheating, scripts, macros, or third-party tools are strictly prohibited.
- ⚠️ Exploiting bugs or glitches for an unfair advantage is not allowed.
- 🤝 Teaming with opponents is strictly prohibited.
- 🏅 Every player must maintain fair play.

🤝 3. Player Conduct

- 🙏 Respect all players, organizers, and tournament staff.
- 🤬 Abusive language, harassment, or threats are not allowed.
- 📢 Report any issue to the organizer with valid proof.

🎮 4. Match Rules

- ⏰ Players must join the match on time.
- 🔑 Room ID and password will be shared by the organizer.
- 📜 Follow all instructions given by the tournament staff.
- 📶 Disconnection or device issues will not automatically result in a remake.
- 📸 Match results may be verified through screenshots or recordings.

❌ 5. Disqualification
A player or team may be disqualified for:

- 🛑 Using hacks or cheats.
- 🆔 Providing false registration details.
- 👤 Playing with an unregistered account.
- 🤝 Deliberate teaming or unfair gameplay.
- 😡 Misbehaving with players or organizers.
- ⚠️ Violating tournament rules.

📢 6. Important Notice

- 💸 Entry fees are non-refundable after registration confirmation, except if the tournament is cancelled by the organizer.
- ⚖️ The organizer's decision will be final in all disputes.
- 🔄 The organizer reserves the right to modify rules when necessary.
- ✅ By participating, all players agree to follow the tournament rules.

🔥 PLAY FAIR • FIGHT HARD • WIN BIG 🔥
🇮🇳 𝐀𝐆 𝐁𝐀𝐓𝐓𝐋𝐄 – LET THE BATTLE BEGIN! 🏆`;

export const DEFAULT_SUPPORT_EMAIL = 'support.agbattle@gmail.com';
export const DEFAULT_TELEGRAM_HANDLE = '@AGBATTLEHELP';
export const DEFAULT_TELEGRAM_URL = 'https://t.me/AGBATTLEHELP';
export const DEFAULT_INSTAGRAM_HANDLE = '@agbattleop';
export const DEFAULT_INSTAGRAM_URL = 'https://instagram.com/agbattleop';

export function normalizeInstagramUrl(raw?: string): string {
  const val = (raw || '').trim();
  if (!val || val.toLowerCase().includes('agbattle_official')) {
    return DEFAULT_INSTAGRAM_URL;
  }
  if (val.startsWith('@')) {
    const clean = val.slice(1).trim();
    return clean ? `https://instagram.com/${clean}` : DEFAULT_INSTAGRAM_URL;
  }
  if (/^[a-zA-Z0-9._]{2,40}$/.test(val)) {
    return `https://instagram.com/${val}`;
  }
  if (/^https?:\/\//i.test(val)) {
    return val;
  }
  return `https://instagram.com/${val.replace(/^\/+/, '')}`;
}

export function extractInstagramHandle(raw?: string): string {
  const val = (raw || '').trim();
  if (!val || val.toLowerCase().includes('agbattle_official')) {
    return DEFAULT_INSTAGRAM_HANDLE;
  }
  if (val.startsWith('@')) return val;
  const match = val.match(/instagram\.com\/([^/?#]+)/i);
  if (match && match[1]) {
    return `@${match[1].replace(/^@/, '')}`;
  }
  return DEFAULT_INSTAGRAM_HANDLE;
}

export const DEFAULT_OFFICIAL_ANNOUNCEMENT_TITLE = '𝐀𝐆 𝐁𝐀𝐓𝐓𝐋𝐄 OFFICIAL RULES';

export const DEFAULT_OFFICIAL_ANNOUNCEMENT_BODY = `📜 *𝐀𝐆 𝐁𝐀𝐓𝐓𝐋𝐄 RULES* 📜

*1. 🆓 FREE TO PLAY*
> AAPKO BAS ADS DEKHNA HAI, PHIR AAPKO COIN MILEGA 💰

*2. ⚔️ FREE MATCH*
> ADS DEKHNE KE BAAD MATCH JOIN HOGA 🪙

*3. 💸 WIN COIN WITHDRAWAL*
> ONLY WINNING COIN HI WITHDRAWAL HOGA ✅

*4. ⚠️ IMPORTANT NOTICE*
> WITHDRAWAL COIN KABHI BHI CHANGE HO SAKTA HAI 📈

*5. 📢 PROFIT*
> JITNA JYADA SUPPORT KAROGE UTNA PROFIT MILEGA 🚀

*6. 📖 RULES IMPORTANT*
> RULES PEHLE READ KARE SAMJHE 🙏

*7. 🚨 DHYAN RAHE*
> RULES BREAK KAROGE TO BAN KIYA JAYEGA 🚫

📢 Please Read Carefully Before Joining Any Match 🔴

---

⚠️ General Guidelines

1️⃣ Check all rules before joining the match ‼️
2️⃣ All Mode Ryden – BAN 🚫
3️⃣ Multiple accounts are strictly not allowed 🚷

If any information such as Game ID, Withdrawal ID, UPI details, or any other identifying details are found to be the same between two accounts, both accounts will be permanently banned.

🚫 No excuses will be accepted, including:
"It's my brother's account" or "It's my friend's account."

NO EXCUSES • NO APPEAL • PERMANENT BAN

4️⃣ POV / Screen Recording is compulsory for ALL players
You must save your POV for 24 hours 🎥
After 24 hours, you may delete it.

5️⃣ Match Limit Rules (CS / Lone Wolf / Others)
• CS + Lone Wolf (1v1 / 2v2) = 12 matches per day
• One Mode only = Max 10 matches per day
• Lone Wolf ₹10 Entry = Max 16 matches
• BR Full Map = No limit
• Survival = No limit

❌ Continuous matches not allowed:
Wrong: 10:00 → 10:10 → 10:20 → 10:30 → 10:40 → 10:50 → 11:00
✅ Right: 10:00 → 10:10 → 10:40 → 11:00 → 11:30

⚠️ Exceeding limit = ₹100 penalty (₹50 for every 5 extra matches).
Any violation of match limits or timing rules may lead to penalty or further action.

6️⃣ Chat & Dealing Rule
Abusive language, sharing personal numbers, or any internal / external dealing in chats is strictly prohibited. Penalty or permanent BAN based on severity.

If your game profile bio, custom room, or anywhere on the platform contains:
"Panel Seller" • "Hack Seller" • Any hack / panel selling related text
➡️ YOU WILL BE BANNED INSTANTLY
🚫 NO REASON 🚫 NO WARNING 🚫 NO POV REQUEST

---

🕒 ID & Password Timing Rule

If match time is 10:00 AM, ID & Pass will be shared 9:55 to 10:05.

⏳ 5-minute wait = starts only after ID & Pass is shared.

📌 Example 1:
Shared at 9:57 → wait till 10:02

📌 Example 2:
Shared at 10:05 → wait till 10:10

⚠️ No extra 5 mins after match time.
➡️ Waiting time starts only after ID & Pass is shared.

---

🎯 Important Rules for Joining

1️⃣ Enter your Free Fire ID Game Name only.
2️⃣ ❌ No stylish, fancy, symbol fonts.
3️⃣ ✅ Only simple plain names get prizes.

📌 Wrong (❌): AGBATTLE , 𝒜𝒢𝐵𝒜𝒯𝒯𝐿𝐸 , AGBatTLE
📌 Correct (✅): AGBATTLE , Agbattle , agbattle

💡 If your in-game name has symbols, type it simply in the app.

---

🔎 POV Request Rule

POV is compulsory for ALL and must be saved for 24 hours.
You can request opponent's POV only with proper proof.
Must be requested within 1 hour of match ending.
⛔ After 1 hour → No help / no POV support.
FIRE BUTTON MUST BE 70%+ VISIBLE IN POV.
❌ If not visible: POV NOT ACCEPTED / NO REFUND / NO PRIZE.
🚫 Blacklisted / Banned ID → INSTANT BAN
🚫 POV sharing in support is NOT ALLOWED

---

📱 Device Rule
✔️ Android & iOS Smartphones
❌ No PC / Emulator / Tablet

⚠️ OFFICIAL GAME RULE:
🎮 ONLY OFFICIAL FREE FIRE MAX FROM PLAY STORE / APP STORE IS ALLOWED.
🚫 No other versions of Free Fire / modified / cloned apps / third-party tools / unofficial game clients

---

📩 Customer Support
Tap Support Center on Account or Home banner (${DEFAULT_SUPPORT_EMAIL}).

---

🛑 Final Note
Follow all rules & timings to avoid penalties.
🙏 Thank You for Cooperating.

🔥 𝐀𝐆 𝐁𝐀𝐓𝐓𝐋𝐄 INDIA'S MOST TRUSTED GAMING & EARNING PLATFORM 🎮⚡`;

export const DEFAULT_CONTACT_TEXT = `Contact Us

Welcome to AG BATTLE Support!

At AG BATTLE, we are committed to providing our users with a smooth, secure, and enjoyable gaming experience. We understand that you may sometimes face issues while using our application, participating in tournaments, making payments, or managing your account.

Our support team is here to help you resolve your concerns and provide the assistance you need.

How Can We Help You?

You can contact us for assistance with the following issues:

Account & Profile Issues

- Account login or registration problems
- Incorrect profile information
- Account access or verification issues
- Username or gaming UID-related queries
- Account suspension or restriction concerns

Tournament Support

- Tournament registration problems
- Entry fee-related queries
- Room ID and Password issues
- Match schedule or timing questions
- Tournament result-related concerns
- Prize distribution or reward queries
- Reporting unfair gameplay or rule violations

Payment & Wallet Support

- Payment successful but coins not credited
- Incorrect wallet balance
- Failed or pending transactions
- Tournament entry fee confirmation
- Reward or withdrawal-related questions, if supported

Before Contacting Support

To help us resolve your issue faster, please provide:

- Your registered name
- Your AG BATTLE User ID
- Your registered phone number or email, if required
- A detailed description of your issue
- Payment screenshot or transaction reference, if applicable
- Tournament name or match details, if applicable

Please do not share your password, OTP, or other confidential account information with anyone.

Support Hours

Our support team will respond to your queries as soon as possible.
Response time may vary depending on the number of requests received and the complexity of the issue.

Thank you for being a part of AG BATTLE.
AG BATTLE Support Team · Play. Compete. Win.`;

export const DEFAULT_ABOUT_TEXT = `About AG BATTLE

Welcome to AG BATTLE 🇮🇳

AG BATTLE is an online gaming and esports tournament platform built for passionate gamers who enjoy competition, teamwork, and the excitement of gaming.

We believe gaming is more than just entertainment. It is a way for people to connect, develop skills, challenge themselves, and become part of a community that shares the same passion.

Our Mission

Our mission is to create an engaging and accessible gaming platform where players can discover tournaments, participate in competitive events, and enjoy an organized gaming experience.

We aim to make tournament participation simple, convenient, and enjoyable for gaming enthusiasts.

Our Vision

Our vision is to build a growing gaming community where players can compete fairly, connect with other gamers, and showcase their gaming abilities.

We want AG BATTLE to become a platform where every player feels welcome and every competition brings excitement.

What We Offer

Online Gaming Tournaments
AG BATTLE provides tournament-related features that allow players to explore and participate in gaming competitions.

Competitive Gaming Experience
We aim to provide players with opportunities to test their skills, develop strategies, and compete with other gaming enthusiasts.

Player Community
We believe in bringing gamers together through shared interests, teamwork, and friendly competition.

Organized Tournament Participation
Our platform aims to make tournament information, registration details, and participation instructions easy to access.

Our Values

Fair Play
We encourage honest competition and respect for tournament rules.

Transparency
We aim to provide clear tournament information, participation requirements, and reward details.

Community
We value our players and believe that a strong gaming community is built through respect and cooperation.

Continuous Improvement
We aim to improve our platform and user experience based on feedback and the evolving needs of our gaming community.

Join the Battle

Whether you are a casual gamer or a competitive player, AG BATTLE invites you to explore the world of online gaming tournaments.

Create your account, discover tournaments, connect with fellow gamers, and become part of the AG BATTLE community.

AG BATTLE
Play Together. Compete Together. Win Together.`;

const LEGACY_SHORT_FAQ_PREFIX = '1. What is AG BATTLE?\nA mobile esports platform where you can join Free Fire';
const LEGACY_SHORT_PRIVACY_PREFIX = 'Privacy Policy\nApp: AG BATTLE\nSupport Email: support.agbattle@gmail.com';

export const DEFAULT_FAQ_TEXT = `Welcome to the AG BATTLE FAQ section.

Here you can find answers to common questions about our application, account registration, tournaments, payments, rewards, and other services.

General Questions

1. What is AG BATTLE?
AG BATTLE is an online gaming and esports tournament platform designed for gaming enthusiasts. Our platform aims to provide players with an engaging environment where they can participate in gaming competitions, improve their skills, and compete with other players.

2. Is AG BATTLE an online tournament platform?
Yes. AG BATTLE provides online gaming tournament-related services through its application. Tournament availability, game mode, match format, and participation requirements may vary depending on the event.

3. How can I start using AG BATTLE?
Download or open the AG BATTLE application, create your account, and complete the required registration steps. Once your account is ready, you can explore the available tournaments and other features.

Account Questions

4. How can I create an account?
Open the application and select the Sign Up or Register option. Enter the required information and follow the instructions displayed on your screen.

5. What should I do if I cannot log in?
Make sure your internet connection is working properly and that you are entering the correct login information.
If you continue to experience login problems, contact our support team with your User ID and a description of the issue.

6. Can I change my account information?
Some profile information may be editable from your account settings. If you cannot update a particular detail, please contact support for assistance.

7. What is my AG BATTLE User ID?
Your AG BATTLE User ID is a unique identification number associated with your account. It may be used by our support team to identify your account and assist you with queries.

Tournament Questions

8. How can I join a tournament?
Go to the Home section and explore the available tournaments. Select your preferred tournament, read the tournament details and rules carefully, and complete the registration process.

9. Is there an entry fee for tournaments?
Some tournaments may require an entry fee, while others may be free to participate in. The entry fee, if applicable, will be displayed in the tournament details before registration.

10. How can I register for a duo tournament?
For duo tournaments, you may be required to provide your teammate's information along with your own details. Make sure both players meet the tournament requirements and submit accurate information during registration.

11. When will I receive the Room ID and Password?
Room ID and Password details will be shared according to the tournament instructions. Please check the tournament page and official announcements before the match starts.

12. What happens if I miss a tournament?
If you miss a tournament due to personal reasons, network problems, or late arrival, your participation may be affected according to the tournament rules. Please join the match on time and follow the instructions provided by the organizer.

13. What should I do if I face a technical issue during a match?
If you experience a technical issue, follow the tournament rules and contact the organizer or support team when possible. Technical issues may not automatically qualify a player for a rematch or refund.

Payment & Wallet Questions

14. How can I add coins to my account?
If the application supports coin purchases, visit the Wallet or Earn section and follow the available payment instructions. Always use the official payment methods provided inside the application.

15. What should I do if my payment is successful but coins are not credited?
Please wait for the transaction to be processed. If the coins are still not credited, contact our support team and provide your transaction reference, payment screenshot, and AG BATTLE User ID.

16. What happens if my payment fails?
If a payment fails, check your bank or payment application for the transaction status. If money was deducted despite a failed transaction, contact support with the transaction details so the issue can be reviewed.

17. Can I get a refund for a tournament entry fee?
Refund eligibility depends on the tournament's specific rules, cancellation policy, and the circumstances of the request. Please review the tournament details before making a payment.

18. Can I transfer coins to another user?
Coin transfer availability depends on the features provided by AG BATTLE. If the transfer feature is not available in the application, users should not assume that coins can be transferred between accounts.

Rewards & Results

19. How will I receive my tournament reward?
Rewards will be distributed according to the tournament's prize details and reward distribution rules. Eligible winners may be required to provide additional information for verification.

20. What should I do if I have not received my reward?
Please check the tournament announcement and reward distribution timeline. If the expected timeline has passed, contact support with your tournament name, player details, and result information.

21. How are tournament winners selected?
Winners are determined according to the rules and scoring system specified for the tournament. Players must follow all tournament instructions to remain eligible for rewards.

Fair Play & Security

22. Is cheating allowed?
No. Cheating, hacking, exploiting bugs, or using unauthorized software is prohibited. Players found violating tournament rules may face disqualification or account restrictions.

23. How can I report a suspicious player?
Contact the support team and provide relevant information, such as the player's name, tournament details, and available evidence. Reports will be reviewed according to the platform's procedures.

24. Is my account information safe?
AG BATTLE takes reasonable measures to protect user information. Users should also protect their accounts by keeping passwords and verification codes private.

Account Deletion

25. How can I delete my account?
Visit the Account section and select Delete Account, if available. Review the deletion information carefully before confirming your request.

26. Can I recover my account after deletion?
Account recovery may not be possible after permanent deletion. Please make sure you understand the consequences before deleting your account.

Still Need Help?

If your question is not answered here, please visit the Contact Us section and contact our support team.
We are here to help you enjoy your AG BATTLE experience.
Thank you for choosing AG BATTLE!`;

export const DEFAULT_PRIVACY_POLICY = `Privacy Policy · AG BATTLE

Last Updated: 2026

AG BATTLE respects the privacy of its users and is committed to handling personal information responsibly.

This Privacy Policy explains what information may be collected when you use the AG BATTLE application, how that information may be used, and what choices may be available to you.

By accessing or using AG BATTLE, you acknowledge that you have read this Privacy Policy.

1. Information We May Collect

Depending on the features you use, AG BATTLE may collect the following categories of information.

Personal Information
- Name or username
- Email address
- Phone number
- Account identification details
- Profile information provided by you

Gaming Information
- In-game name
- Gaming UID
- Team name
- Tournament registration information
- Match participation details
- Tournament results

Payment Information
When you make a payment through the application, transaction-related information may be processed:
- Transaction reference number
- Payment status
- Payment amount
- Date and time of transaction
- Related tournament or wallet information
Payment card details, banking credentials, or other sensitive payment information should be handled by the relevant payment provider where applicable.

Technical Information
We may collect certain technical information to help operate and maintain the application:
- Device type
- Operating system
- Application version
- IP address
- Log information
- Error reports
- App performance information
The information collected depends on the services and technologies used by the application.

2. How We Use Your Information

AG BATTLE may use your information for the following purposes:
- To create and manage your account
- To provide access to application features
- To register users for tournaments
- To verify tournament participation
- To process payments and related transactions
- To distribute eligible tournament rewards
- To respond to support requests
- To investigate payment or account-related issues
- To maintain platform security
- To prevent fraud, cheating, or misuse
- To improve application performance
- To communicate important service updates
- To comply with applicable legal obligations

3. Tournament Information

When you participate in a tournament, certain information may be required to organize and manage the event. This may include your username, gaming UID, team details, match information, and tournament results. Some tournament information may be visible to other participants or published in tournament announcements, leaderboards, or result pages. Please review the tournament details before submitting your registration.

4. Payment Information

AG BATTLE may use third-party payment services to process transactions. Payment providers may process information according to their own privacy policies and terms. AG BATTLE does not ask users to share their banking password, UPI PIN, or OTP with customer support. Never share confidential payment credentials with anyone.

5. Sharing of Information

AG BATTLE does not sell personal information to advertisers. Information may be shared with service providers when necessary to operate the application, including hosting and infrastructure providers, payment processing services, customer support services, security and fraud prevention services, and application analytics providers. Information may also be disclosed when required by applicable law or when necessary to protect the rights, safety, and security of users or the platform.

6. Data Security

We take reasonable technical and organizational measures to protect user information from unauthorized access, loss, misuse, alteration, or disclosure. However, no electronic storage system or internet transmission method can be guaranteed to be completely secure. Users are responsible for keeping their account credentials confidential.

7. Data Retention

AG BATTLE may retain information for as long as necessary to maintain your account, provide tournament and wallet services, resolve disputes, enforce agreements, and comply with legal obligations.`;

export const DEFAULT_TERMS_CONDITIONS = `Terms & Conditions
App: AG BATTLE
Support Email: support.agbattle@gmail.com
Effective: 2026

By registering for or using AG BATTLE, you agree to these Terms & Conditions and our Privacy Policy. If you do not agree, please discontinue use of the app.

1. Eligibility
You must provide accurate Free Fire IGN and UID information and be legally permitted to participate in skill-based esports competitions in your jurisdiction. One player may operate only one account.

2. Your Account
You are responsible for safeguarding your account credentials. Selling, sharing, or transferring accounts is prohibited. Notify support.agbattle@gmail.com immediately if you notice unauthorized activity.

3. Matches & Fair Play
Match rules, entry fees, and prize pools are displayed prior to joining. Teaming, hacks, macros, scripts, bug exploits, or sharing room credentials publicly will result in immediate disqualification, account ban, and coin forfeiture.

4. 𝐀𝐆 Coins, Wallet & Withdrawals
UPI deposits require valid 10–20 character UTR verification. Only Game Win Coins won in tournaments are eligible for withdrawal (Google Play Redeem Code ₹10–₹100 or UPI ₹1,000–₹5,000 INR); UPI-added and bonus coins are for playing matches only and cannot be withdrawn.`;

export const COIN_EXPIRATION_HOURS = 24;
export const COIN_EXPIRATION_MS = COIN_EXPIRATION_HOURS * 60 * 60 * 1000;

export function isUserCoinBalanceExpired(
  profile: Partial<UserProfile> | null | undefined,
  nowMs = Date.now()
): boolean {
  if (!profile) return false;
  const expiresAt = Number(profile.coinExpiresAtMs) || 0;
  return expiresAt > 0 && nowMs >= expiresAt;
}

export async function expireUserCoinsIfDue(uid: string): Promise<boolean> {
  if (!uid) return false;
  const activeUid = auth.currentUser?.uid || uid;
  const userRef = doc(db, 'users', activeUid);

  try {
    const preSnap = await getDoc(userRef);
    if (!preSnap.exists()) return false;
    const preData = preSnap.data() as UserProfile;
    const preExpiresAt = Number(preData.coinExpiresAtMs) || 0;
    if (!preExpiresAt || Date.now() < preExpiresAt + 15000) {
      return false;
    }

    let didReset = false;
    let prevBalance = 0;
    let safeUsername = 'Player';
    let safeEmail = `${activeUid}@player.agbattle`;

    await runTransaction(db, async (tx) => {
      const snap = await tx.get(userRef);
      if (!snap.exists()) return;
      const uData = snap.data() as UserProfile;
      const expiresAt = Number(uData.coinExpiresAtMs) || 0;
      if (!expiresAt || Date.now() < expiresAt + 15000) return;

      prevBalance = Math.max(0, Math.floor(Number(uData.coins) || 0));
      const prevWinning = Math.min(prevBalance, Math.max(0, Math.floor(Number(uData.winningCoins) || 0)));
      safeUsername = (uData.username || uData.ign || uData.name || 'Player').trim().slice(0, 60) || 'Player';
      safeEmail = (uData.email || auth.currentUser?.email || '').trim().slice(0, 120) || `${activeUid}@player.agbattle`;

      tx.update(userRef, {
        coins: 0,
        winningCoins: 0,
        watchCoins: 0,
        coinClaimedAtMs: 0,
        coinExpiresAtMs: 0,
        updatedAt: serverTimestamp(),
      });

      if (prevBalance > 0) {
        const txRef = doc(collection(db, 'coinTransactions'));
        tx.set(txRef, {
          userId: activeUid,
          username: safeUsername,
          userEmail: safeEmail,
          type: 'coin_expired',
          prevBalance,
          delta: -prevBalance,
          newBalance: 0,
          prevWinningCoins: prevWinning,
          newWinningCoins: 0,
          reason: '24-hour AG Coins balance validity reset to 0',
          adminId: activeUid,
          adminEmail: 'system@agbattle.auto',
          createdAt: serverTimestamp(),
        });
      }

      didReset = true;
    });

    if (didReset && prevBalance > 0) {
      void recordUserActivity({
        userId: activeUid,
        username: safeUsername,
        email: safeEmail,
        eventType: 'coin_expired',
        title: 'AG Coins Reset to 0',
        details: `Previous ${prevBalance} AG Coins balance automatically reset to 0 after 24 hours`,
      });
    }

    return didReset;
  } catch {
    // Gracefully ignore minor client/server clock skew or offline errors; will retry on next check
    return false;
  }
}

export const DEFAULT_WITHDRAW_COIN_RATE = 120;
export const DEFAULT_UPI_TIERS = '1000:120000,2000:240000,3000:360000,5000:600000';
export const DEFAULT_REDEEM_TIERS = '10:1200,30:3600,50:6000,100:12000';

export interface WithdrawTierOption {
  amountRs: number;
  coins: number;
}

export function parseWithdrawTierOptions(
  raw: string | undefined,
  method: WithdrawalMethod,
  withdrawCoinRate: number = DEFAULT_WITHDRAW_COIN_RATE
): WithdrawTierOption[] {
  const minRs = method === 'google_play' ? 10 : 1000;
  const maxRs = method === 'google_play' ? 100 : 5000;
  const rate = Math.max(1, Number(withdrawCoinRate) || DEFAULT_WITHDRAW_COIN_RATE);
  const fallbackRs = method === 'google_play' ? [10, 30, 50, 100] : [1000, 2000, 3000, 5000];

  const byRs = new Map<number, number>();
  (raw || '')
    .split(/[\s,;]+/)
    .map((token) => token.trim())
    .filter(Boolean)
    .forEach((token) => {
      const [rsRaw, coinsRaw] = token.split(':');
      const amountRs = Math.floor(Number(rsRaw));
      if (!Number.isFinite(amountRs) || amountRs < minRs || amountRs > maxRs) return;
      const parsedCoins = coinsRaw !== undefined ? Math.floor(Number(coinsRaw)) : NaN;
      const coins =
        Number.isFinite(parsedCoins) && parsedCoins >= amountRs && parsedCoins <= 10000000
          ? parsedCoins
          : Math.max(1, Math.round(amountRs * rate));
      byRs.set(amountRs, coins);
    });

  if (byRs.size > 0) {
    return Array.from(byRs.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([amountRs, coins]) => ({ amountRs, coins }));
  }

  return fallbackRs.map((amountRs) => ({
    amountRs,
    coins: Math.max(1, Math.round(amountRs * rate)),
  }));
}

export function parseWithdrawTiers(raw: string | undefined, method: WithdrawalMethod): number[] {
  return parseWithdrawTierOptions(raw, method).map((t) => t.amountRs);
}

export const DEFAULT_PUBLIC_SETTINGS: PublicSettings = {
  appName: 'AG BATTLE',
  tagline: 'PLAY · EARN · WIN',
  accentColor: '#2f7bff',
  coinRate: 1,
  withdrawCoinRate: DEFAULT_WITHDRAW_COIN_RATE,
  minTopup: 10,
  refUser: 10,
  refRef: 10,
  announcement: '',
  maintenance: false,
  registration: true,
  google: true,
  logoUrl: DEFAULT_LOGO_URL,
  upiLogoUrl: '',
  redeemLogoUrl: '',
  upiWithdrawTiers: DEFAULT_UPI_TIERS,
  redeemWithdrawTiers: DEFAULT_REDEEM_TIERS,
  upiPayoutEnabled: true,
  redeemPayoutEnabled: true,
  rulesText: DEFAULT_TOURNAMENT_RULES,
  supportEmail: DEFAULT_SUPPORT_EMAIL,
  whatsappNumber: 'WhatsApp Official Channel',
  websiteUrl: 'https://agbattle.app',
  youtubeUrl: '',
  whatsappUrl: DEFAULT_WHATSAPP_CHANNEL_URL,
  instagramUrl: DEFAULT_INSTAGRAM_URL,
  telegramHandle: DEFAULT_TELEGRAM_HANDLE,
  telegramUrl: DEFAULT_TELEGRAM_URL,
  minWithdraw: 1200,
  contactText: DEFAULT_CONTACT_TEXT,
  aboutText: DEFAULT_ABOUT_TEXT,
  faqText: DEFAULT_FAQ_TEXT,
  privacyText: DEFAULT_PRIVACY_POLICY,
  termsText: DEFAULT_TERMS_CONDITIONS,
  promoTitle: 'JOIN AG BATTLE COMMUNITY',
  promoSubtitle: 'Daily Free Fire custom rooms, live highlights & instant prize updates',
  playAdsEnabled: true,
  customPlayAdTitle: '',
  customPlayAdSubtitle: '',
  customPlayAdUrl: '',
  customPlayAdLogoUrl: '',
  earnEnabled: true,
  dailyTasksEnabled: true,
  spinEnabled: true,
  watchAdsEnabled: true,
  leaderboardEnabled: true,
  referralEnabled: true,
  rulesCardEnabled: true,
  myContestsEnabled: true,
  dailyLoginCoins: 5,
  dailyCheckInCoins: 5,
  watchAdCoins: 10,
  watchAdsDailyLimit: 6,
  watchAdBonusCoins: 30,
  joinTaskCoins: 10,
  playTaskCoins: 15,
  missionProfileCoins: 10,
  missionTourCoins: 5,
  missionAnnCoins: 5,
  missionReferralCoins: 15,
  spinsDailyLimit: 3,
  spinSlicesCsv: '100,50,2x,30,5,20,X,10',
  adDurationSeconds: 5,
  maintenanceMessage: 'Scheduled maintenance is in progress. Please check back soon.',
  promoBannerUrl: '',
  homeSectionTitle: 'Featured Tournaments',
  hiddenModesCsv: '',
  quickTopupPresets: '20,50,100,200,500',
  withdrawNoticeText:
    'UPI-added coins, ads coins and other non-winning balances are not eligible for withdrawal. Only Game Win Coins won in tournaments can be withdrawn.',
  appVersion: '2.4.0',
  latestVersionCode: 240,
  minSupportedVersion: '2.0.0',
  minSupportedVersionCode: 200,
  apkDownloadUrl: '',
  updateTitle: 'NEW UPDATE AVAILABLE!',
  updateDescription:
    'Please update your AG BATTLE application to the latest version to continue enjoying the best gaming experience.',
  releaseNotes: '',
  releaseDate: '',
  forceUpdate: false,
  updateAvailable: true,
  apkGithubRepo: '',
  apkFileSizeBytes: 0,
  updateNoticeText: '',
  adminIdleTimeoutMinutes: 30,
  whatsappBannerUrl: '',
  whatsappBannerEnabled: true,
  instagramBannerUrl: '',
  instagramBannerEnabled: true,
  youtubeBannerUrl: '',
  youtubeBannerEnabled: true,
  admobEnabled: true,
  admobTestMode: false,
  admobAppId: 'ca-app-pub-1024293863647092~1122755107',
  admobBannerEnabled: false,
  admobInterstitialEnabled: false,
  admobRewardedEnabled: true,
  admobRewardedInterstitialEnabled: false,
  admobNativeEnabled: false,
  admobAppPromoEnabled: false,
  admobBannerUnitId: 'ca-app-pub-3940256099942544/9214589741',
  admobInterstitialUnitId: 'ca-app-pub-3940256099942544/1033173712',
  admobRewardedUnitId: 'ca-app-pub-1024293863647092/2458044195',
  admobRewardedInterstitialUnitId: 'ca-app-pub-3940256099942544/5354046379',
  admobNativeUnitId: 'ca-app-pub-3940256099942544/2247696110',
  admobAppPromoUnitId: 'ca-app-pub-3940256099942544/2247696110',
  admobInterstitialFrequency: 3,
  admobBannerPositionsCsv: 'home,tournaments,results,free_match,earn,wallet',
  admobRewardedCoins: 10,
  admobRewardedInterstitialCoins: 15,
  admobAutoTimerEnabled: false,
  admobAutoTimerMinutes: 5,
  admobWatchJoinEnabled: true,
  admobWatchJoinFreeEnabled: true,
  admobWatchJoinPaidEnabled: true,
  admobAppOpenEnabled: false,
  admobAppOpenUnitId: 'ca-app-pub-3940256099942544/9257395921',
  admobAppOpenCooldownMinutes: 10,
  supportAvailabilityText: '',
  supportExpectedResponseText: '',
  supportAcceptingChat: true,
};

export function resolvePublicSettings(raw?: Partial<PublicSettings>): PublicSettings {
  const merged: PublicSettings = {
    ...DEFAULT_PUBLIC_SETTINGS,
    ...(raw || {}),
  };
  if (!merged.tagline?.trim()) {
    merged.tagline = DEFAULT_PUBLIC_SETTINGS.tagline;
  }
  if (!merged.accentColor?.trim()) {
    merged.accentColor = DEFAULT_PUBLIC_SETTINGS.accentColor;
  }
  if (!merged.whatsappUrl?.trim()) {
    merged.whatsappUrl = DEFAULT_WHATSAPP_CHANNEL_URL;
  }
  if (
    !merged.instagramUrl?.trim() ||
    merged.instagramUrl.trim().toLowerCase().includes('agbattle_official')
  ) {
    merged.instagramUrl = DEFAULT_INSTAGRAM_URL;
  }
  if (!merged.supportEmail?.trim() || merged.supportEmail.trim().toLowerCase() === ADMIN_EMAIL) {
    merged.supportEmail = DEFAULT_SUPPORT_EMAIL;
  }
  if (
    !merged.telegramHandle?.trim() ||
    merged.telegramHandle.trim().toLowerCase() === '@agbattle_official'
  ) {
    merged.telegramHandle = DEFAULT_TELEGRAM_HANDLE;
  }
  if (
    !merged.telegramUrl?.trim() ||
    merged.telegramUrl.trim().toLowerCase().includes('agbattle_official')
  ) {
    merged.telegramUrl = DEFAULT_TELEGRAM_URL;
  }
  if (!merged.withdrawCoinRate || Number(merged.withdrawCoinRate) <= 0) {
    merged.withdrawCoinRate = DEFAULT_WITHDRAW_COIN_RATE;
  }
  if (
    !merged.upiWithdrawTiers?.trim() ||
    (raw?.withdrawCoinRate === undefined && merged.upiWithdrawTiers.trim() === '1000,2000,3000,5000')
  ) {
    merged.upiWithdrawTiers = DEFAULT_UPI_TIERS;
  }
  if (
    !merged.redeemWithdrawTiers?.trim() ||
    (raw?.withdrawCoinRate === undefined && merged.redeemWithdrawTiers.trim() === '10,30,50,100')
  ) {
    merged.redeemWithdrawTiers = DEFAULT_REDEEM_TIERS;
  }
  if (merged.upiPayoutEnabled === undefined) {
    merged.upiPayoutEnabled = true;
  }
  if (merged.redeemPayoutEnabled === undefined) {
    merged.redeemPayoutEnabled = true;
  }
  if (!merged.minWithdraw || (raw?.withdrawCoinRate === undefined && merged.minWithdraw < 1200)) {
    merged.minWithdraw = 1200;
  }
  if (!merged.contactText?.trim()) {
    merged.contactText = DEFAULT_CONTACT_TEXT;
  }
  if (!merged.aboutText?.trim()) {
    merged.aboutText = DEFAULT_ABOUT_TEXT;
  }
  if (!merged.faqText?.trim() || merged.faqText.startsWith(LEGACY_SHORT_FAQ_PREFIX)) {
    merged.faqText = DEFAULT_FAQ_TEXT;
  }
  if (!merged.privacyText?.trim() || merged.privacyText.startsWith(LEGACY_SHORT_PRIVACY_PREFIX)) {
    merged.privacyText = DEFAULT_PRIVACY_POLICY;
  }
  if (!merged.termsText?.trim()) {
    merged.termsText = DEFAULT_TERMS_CONDITIONS;
  }
  if (!merged.rulesText?.trim() || merged.rulesText.startsWith(LEGACY_SHORT_RULES_PREFIX)) {
    merged.rulesText = DEFAULT_TOURNAMENT_RULES;
  }
  if (merged.playAdsEnabled === undefined) merged.playAdsEnabled = true;
  if (merged.earnEnabled === undefined) merged.earnEnabled = true;
  if (merged.dailyTasksEnabled === undefined) merged.dailyTasksEnabled = true;
  if (merged.spinEnabled === undefined) merged.spinEnabled = true;
  if (merged.watchAdsEnabled === undefined) merged.watchAdsEnabled = true;
  if (merged.leaderboardEnabled === undefined) merged.leaderboardEnabled = true;
  if (merged.referralEnabled === undefined) merged.referralEnabled = true;
  if (merged.rulesCardEnabled === undefined) merged.rulesCardEnabled = true;
  if (merged.myContestsEnabled === undefined) merged.myContestsEnabled = true;
  if (merged.whatsappBannerEnabled === undefined) merged.whatsappBannerEnabled = true;
  if (merged.instagramBannerEnabled === undefined) merged.instagramBannerEnabled = true;
  if (merged.youtubeBannerEnabled === undefined) merged.youtubeBannerEnabled = true;

  merged.dailyLoginCoins = Math.max(0, Math.min(500, Math.floor(Number(merged.dailyLoginCoins ?? 5))));
  merged.dailyCheckInCoins = Math.max(0, Math.min(500, Math.floor(Number(merged.dailyCheckInCoins ?? 5))));
  merged.watchAdCoins = Math.max(0, Math.min(500, Math.floor(Number(merged.watchAdCoins ?? 10))));
  merged.watchAdsDailyLimit = Math.max(1, Math.min(50, Math.floor(Number(merged.watchAdsDailyLimit ?? 6))));
  merged.watchAdBonusCoins = Math.max(0, Math.min(1000, Math.floor(Number(merged.watchAdBonusCoins ?? 30))));
  merged.joinTaskCoins = Math.max(0, Math.min(500, Math.floor(Number(merged.joinTaskCoins ?? 10))));
  merged.playTaskCoins = Math.max(0, Math.min(500, Math.floor(Number(merged.playTaskCoins ?? 15))));
  merged.missionProfileCoins = Math.max(0, Math.min(500, Math.floor(Number(merged.missionProfileCoins ?? 10))));
  merged.missionTourCoins = Math.max(0, Math.min(500, Math.floor(Number(merged.missionTourCoins ?? 5))));
  merged.missionAnnCoins = Math.max(0, Math.min(500, Math.floor(Number(merged.missionAnnCoins ?? 5))));
  merged.missionReferralCoins = Math.max(0, Math.min(500, Math.floor(Number(merged.missionReferralCoins ?? 15))));
  merged.spinsDailyLimit = Math.max(1, Math.min(50, Math.floor(Number(merged.spinsDailyLimit ?? 3))));
  merged.adDurationSeconds = Math.max(3, Math.min(30, Math.floor(Number(merged.adDurationSeconds ?? 5))));

  if (!merged.spinSlicesCsv?.trim()) {
    merged.spinSlicesCsv = DEFAULT_PUBLIC_SETTINGS.spinSlicesCsv;
  }
  if (!merged.maintenanceMessage?.trim()) {
    merged.maintenanceMessage = DEFAULT_PUBLIC_SETTINGS.maintenanceMessage;
  }
  if (!merged.homeSectionTitle?.trim()) {
    merged.homeSectionTitle = DEFAULT_PUBLIC_SETTINGS.homeSectionTitle;
  }
  if (!merged.quickTopupPresets?.trim()) {
    merged.quickTopupPresets = DEFAULT_PUBLIC_SETTINGS.quickTopupPresets;
  }
  if (!merged.withdrawNoticeText?.trim()) {
    merged.withdrawNoticeText = DEFAULT_PUBLIC_SETTINGS.withdrawNoticeText;
  }
  if (!merged.appVersion?.trim()) {
    merged.appVersion = DEFAULT_PUBLIC_SETTINGS.appVersion;
  }
  merged.latestVersionCode = Math.max(
    1,
    Math.min(999999, Math.floor(Number(merged.latestVersionCode ?? 240)))
  );
  if (!merged.minSupportedVersion?.trim()) {
    merged.minSupportedVersion = DEFAULT_PUBLIC_SETTINGS.minSupportedVersion;
  }
  merged.minSupportedVersionCode = Math.max(
    1,
    Math.min(999999, Math.floor(Number(merged.minSupportedVersionCode ?? 200)))
  );
  if (!merged.updateTitle?.trim()) {
    merged.updateTitle = DEFAULT_PUBLIC_SETTINGS.updateTitle;
  }
  if (!merged.updateDescription?.trim()) {
    merged.updateDescription = DEFAULT_PUBLIC_SETTINGS.updateDescription;
  }
  if (merged.forceUpdate === undefined) merged.forceUpdate = false;
  if (merged.updateAvailable === undefined) merged.updateAvailable = true;
  merged.apkFileSizeBytes = Math.max(
    0,
    Math.min(500000000, Math.floor(Number(merged.apkFileSizeBytes ?? 0)))
  );
  merged.adminIdleTimeoutMinutes = Math.max(
    5,
    Math.min(240, Math.floor(Number(merged.adminIdleTimeoutMinutes ?? 30)))
  );
  if (merged.admobEnabled === undefined) merged.admobEnabled = true;
  if (merged.admobTestMode === undefined) merged.admobTestMode = true;
  const useTestDefaults = merged.admobTestMode !== false;
  if (!merged.admobAppId?.trim() || (!useTestDefaults && isGoogleTestAdId(merged.admobAppId))) {
    merged.admobAppId = ADMOB_PROD_APP_ID;
  }
  if (merged.admobBannerEnabled === undefined) merged.admobBannerEnabled = true;
  if (merged.admobInterstitialEnabled === undefined) merged.admobInterstitialEnabled = true;
  if (merged.admobRewardedEnabled === undefined) merged.admobRewardedEnabled = true;
  if (merged.admobRewardedInterstitialEnabled === undefined) {
    merged.admobRewardedInterstitialEnabled = true;
  }
  if (merged.admobNativeEnabled === undefined) merged.admobNativeEnabled = true;
  if (merged.admobAppPromoEnabled === undefined) merged.admobAppPromoEnabled = true;
  if (!merged.admobBannerUnitId?.trim()) {
    merged.admobBannerUnitId = useTestDefaults ? DEFAULT_PUBLIC_SETTINGS.admobBannerUnitId : '';
  }
  if (!merged.admobInterstitialUnitId?.trim()) {
    merged.admobInterstitialUnitId = useTestDefaults
      ? DEFAULT_PUBLIC_SETTINGS.admobInterstitialUnitId
      : '';
  }
  if (
    !merged.admobRewardedUnitId?.trim() ||
    (!useTestDefaults && isGoogleTestAdId(merged.admobRewardedUnitId))
  ) {
    merged.admobRewardedUnitId = ADMOB_PROD_REWARDED_UNIT_ID;
  }
  if (!merged.admobRewardedInterstitialUnitId?.trim()) {
    merged.admobRewardedInterstitialUnitId = useTestDefaults
      ? DEFAULT_PUBLIC_SETTINGS.admobRewardedInterstitialUnitId
      : '';
  }
  if (!merged.admobNativeUnitId?.trim()) {
    merged.admobNativeUnitId = useTestDefaults ? DEFAULT_PUBLIC_SETTINGS.admobNativeUnitId : '';
  }
  if (!merged.admobAppPromoUnitId?.trim()) {
    merged.admobAppPromoUnitId = useTestDefaults ? DEFAULT_PUBLIC_SETTINGS.admobAppPromoUnitId : '';
  }
  merged.admobInterstitialFrequency = Math.max(
    1,
    Math.min(20, Math.floor(Number(merged.admobInterstitialFrequency ?? 3)))
  );
  if (!merged.admobBannerPositionsCsv?.trim()) {
    merged.admobBannerPositionsCsv = DEFAULT_PUBLIC_SETTINGS.admobBannerPositionsCsv;
  }
  merged.admobRewardedCoins = Math.max(
    0,
    Math.min(500, Math.floor(Number(merged.admobRewardedCoins ?? merged.watchAdCoins ?? 10)))
  );
  merged.admobRewardedInterstitialCoins = Math.max(
    0,
    Math.min(500, Math.floor(Number(merged.admobRewardedInterstitialCoins ?? 15)))
  );
  if (merged.admobAutoTimerEnabled === undefined) merged.admobAutoTimerEnabled = true;
  const rawTimerMins = Number(merged.admobAutoTimerMinutes ?? 5);
  merged.admobAutoTimerMinutes = Number.isFinite(rawTimerMins)
    ? Math.max(1, Math.min(60, Math.floor(rawTimerMins)))
    : 5;
  if (merged.admobWatchJoinEnabled === undefined) merged.admobWatchJoinEnabled = true;
  if (merged.admobWatchJoinFreeEnabled === undefined) merged.admobWatchJoinFreeEnabled = true;
  if (merged.admobWatchJoinPaidEnabled === undefined) merged.admobWatchJoinPaidEnabled = true;
  if (merged.admobAppOpenEnabled === undefined) merged.admobAppOpenEnabled = false;
  if (!merged.admobAppOpenUnitId?.trim()) {
    merged.admobAppOpenUnitId = useTestDefaults ? DEFAULT_PUBLIC_SETTINGS.admobAppOpenUnitId : '';
  }
  const rawAppOpenCd = Number(merged.admobAppOpenCooldownMinutes ?? 10);
  merged.admobAppOpenCooldownMinutes = Number.isFinite(rawAppOpenCd)
    ? Math.max(1, Math.min(120, Math.floor(rawAppOpenCd)))
    : 10;
  merged.supportAvailabilityText = (merged.supportAvailabilityText || '').trim().slice(0, 140);
  merged.supportExpectedResponseText = (merged.supportExpectedResponseText || '').trim().slice(0, 140);
  if (merged.supportAcceptingChat === undefined) merged.supportAcceptingChat = true;
  return merged;
}

export function parseQuickTopupPresets(raw?: string): number[] {
  const parsed = (raw || '')
    .split(/[\s,;]+/)
    .map((s) => Math.floor(Number(s.trim())))
    .filter((n) => Number.isFinite(n) && n >= 1 && n <= 100000);
  const unique = Array.from(new Set(parsed)).slice(0, 8);
  return unique.length > 0 ? unique : [20, 50, 100, 200, 500];
}

export function parseHiddenModes(raw?: string): Set<string> {
  return new Set(
    (raw || '')
      .split(/[,;]+/)
      .map((s) => s.trim())
      .filter(Boolean)
  );
}

export const DEFAULT_PAYMENT_SETTINGS: PaymentSettings = {
  upi: '8170847192@fam',
};

export function getTodayKey(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}_${m}_${day}`;
}

export function getYesterdayKey(): string {
  const d = new Date();
  d.setDate(d.getDate() - 1);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}_${m}_${day}`;
}

const STREAK_MULTIPLIERS = [1, 2, 3, 4, 5, 6, 10] as const;

export function getEscalatingStreakSchedule(baseCoins = 5): number[] {
  const safeBase = Math.max(0, Math.min(500, Math.floor(Number(baseCoins) || 0)));
  if (safeBase === 0) return STREAK_MULTIPLIERS.map(() => 0);
  return STREAK_MULTIPLIERS.map((mult) => Math.min(500, Math.max(1, Math.round(safeBase * mult))));
}

export interface DailyStreakState {
  claimedToday: boolean;
  activeStreak: number;
  nextDay: number;
  streakBroken: boolean;
}

export function computeDailyStreakState(
  lastDailyLoginDate?: string,
  currentStreak?: number,
  todayKey = getTodayKey(),
  yesterdayKey = getYesterdayKey()
): DailyStreakState {
  const safeStreak = Math.max(0, Math.min(365, Math.floor(Number(currentStreak) || 0)));
  if (lastDailyLoginDate === todayKey) {
    const active = Math.min(7, Math.max(1, safeStreak || 1));
    return { claimedToday: true, activeStreak: active, nextDay: active, streakBroken: false };
  }
  if (lastDailyLoginDate === yesterdayKey && safeStreak >= 1) {
    const active = Math.min(7, safeStreak);
    return {
      claimedToday: false,
      activeStreak: active,
      nextDay: active >= 7 ? 1 : active + 1,
      streakBroken: false,
    };
  }
  return {
    claimedToday: false,
    activeStreak: 0,
    nextDay: 1,
    streakBroken: Boolean(lastDailyLoginDate && safeStreak > 0),
  };
}

export function isAdminEmail(email?: string | null): boolean {
  return (email || '').trim().toLowerCase() === ADMIN_EMAIL;
}

export async function ensureAdminRecord(user: User): Promise<void> {
  if (!user.emailVerified || !isAdminEmail(user.email)) return;
  try {
    const adminRef = doc(db, 'admins', user.uid);
    const snap = await getDoc(adminRef);
    if (!snap.exists()) {
      await setDoc(adminRef, {
        email: (user.email || ADMIN_EMAIL).trim().toLowerCase(),
        role: 'owner',
        displayName: (user.displayName || 'Owner').trim().slice(0, 80),
        active: true,
        addedBy: 'system',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const data = snap.data() as { role?: string; active?: boolean };
      if (data.role !== 'owner' || data.active === false) {
        await updateDoc(adminRef, {
          role: 'owner',
          active: true,
          updatedAt: serverTimestamp(),
        }).catch(() => {});
      }
    }
  } catch (err) {
    console.warn('Could not sync admin grant doc:', err);
  }
}

export async function seedInitialAdminData(): Promise<void> {
  try {
    const pubRef = doc(db, 'settings', 'public');
    const pubSnap = await getDoc(pubRef);
    if (!pubSnap.exists()) {
      await setDoc(pubRef, {
        ...DEFAULT_PUBLIC_SETTINGS,
        updatedAt: serverTimestamp(),
      });
    } else {
      const existingPub = pubSnap.data() as Partial<PublicSettings>;
      const patchPub: Record<string, unknown> = {};
      if (
        !existingPub.supportEmail?.trim() ||
        existingPub.supportEmail.trim().toLowerCase() === ADMIN_EMAIL
      ) {
        patchPub.supportEmail = DEFAULT_SUPPORT_EMAIL;
      }
      if (
        !existingPub.telegramHandle?.trim() ||
        existingPub.telegramHandle.trim().toLowerCase() === '@agbattle_official'
      ) {
        patchPub.telegramHandle = DEFAULT_TELEGRAM_HANDLE;
      }
      if (
        !existingPub.telegramUrl?.trim() ||
        existingPub.telegramUrl.trim().toLowerCase().includes('agbattle_official')
      ) {
        patchPub.telegramUrl = DEFAULT_TELEGRAM_URL;
      }
      if (
        !existingPub.instagramUrl?.trim() ||
        existingPub.instagramUrl.trim().toLowerCase().includes('agbattle_official')
      ) {
        patchPub.instagramUrl = DEFAULT_INSTAGRAM_URL;
      }
      if (existingPub.withdrawCoinRate === undefined) {
        patchPub.withdrawCoinRate = DEFAULT_WITHDRAW_COIN_RATE;
        if (!existingPub.upiWithdrawTiers?.trim() || existingPub.upiWithdrawTiers.trim() === '1000,2000,3000,5000') {
          patchPub.upiWithdrawTiers = DEFAULT_UPI_TIERS;
        }
        if (!existingPub.redeemWithdrawTiers?.trim() || existingPub.redeemWithdrawTiers.trim() === '10,30,50,100') {
          patchPub.redeemWithdrawTiers = DEFAULT_REDEEM_TIERS;
        }
        if (!existingPub.minWithdraw || existingPub.minWithdraw < 1200) {
          patchPub.minWithdraw = 1200;
        }
      }
      if (Object.keys(patchPub).length > 0) {
        await updateDoc(pubRef, {
          ...patchPub,
          updatedAt: serverTimestamp(),
        }).catch(() => {});
      }
    }

    const payRef = doc(db, 'settings', 'payment');
    const paySnap = await getDoc(payRef);
    if (!paySnap.exists()) {
      await setDoc(payRef, {
        ...DEFAULT_PAYMENT_SETTINGS,
        updatedAt: serverTimestamp(),
      });
    }

    const trnSnap = await getDocs(
      query(
        collection(db, 'tournaments'),
        where('status', 'in', ['upcoming', 'open', 'ongoing', 'closed', 'done', 'cancelled'])
      )
    );
    if (trnSnap.empty) {
      await seedSampleTournaments();
    }

    const officialRef = doc(db, 'announcements', 'official_rules');
    const officialSnap = await getDoc(officialRef).catch(() => null);
    if (!officialSnap || !officialSnap.exists()) {
      await setDoc(officialRef, {
        title: DEFAULT_OFFICIAL_ANNOUNCEMENT_TITLE,
        category: 'ANNOUNCEMENT',
        body: DEFAULT_OFFICIAL_ANNOUNCEMENT_BODY,
        active: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }).catch(() => {});
    } else {
      const existingBody = (officialSnap.data() as { body?: string })?.body || '';
      if (existingBody === DEFAULT_TOURNAMENT_RULES || existingBody.includes('PBO ESPORTS')) {
        await updateDoc(officialRef, {
          title: DEFAULT_OFFICIAL_ANNOUNCEMENT_TITLE,
          body: DEFAULT_OFFICIAL_ANNOUNCEMENT_BODY,
          updatedAt: serverTimestamp(),
        }).catch(() => {});
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'settings');
  }
}

export async function seedSampleTournaments(): Promise<void> {
  const samples: {
    title: string;
    mode: TournamentMode;
    map: string;
    fee: number;
    prize: number;
    perKill: number;
    matchType: TournamentMatchType;
    version: TournamentVersion;
    slots: number;
    time: string;
    shortId: string;
  }[] = [
    {
      title: 'Full Map BR Showdown',
      mode: 'Full Map',
      map: 'Bermuda',
      fee: 15,
      prize: 500,
      perKill: 10,
      matchType: 'Duo',
      version: 'TPP',
      slots: 48,
      time: 'Today 8:00 PM',
      shortId: '#5589',
    },
    {
      title: 'Clash Squad 4v4 Rush',
      mode: 'Clash Squad',
      map: 'Bermuda',
      fee: 20,
      prize: 300,
      perKill: 5,
      matchType: 'Squad',
      version: 'TPP',
      slots: 12,
      time: 'Today 9:00 PM',
      shortId: '#5590',
    },
    {
      title: 'Free Match Practice Arena',
      mode: 'Free Match',
      map: 'Purgatory',
      fee: 0,
      prize: 100,
      perKill: 5,
      matchType: 'Solo',
      version: 'TPP',
      slots: 48,
      time: 'Today 10:00 PM',
      shortId: '#5591',
    },
  ];

  try {
    const batch = writeBatch(db);
    samples.forEach((s) => {
      const ref = doc(collection(db, 'tournaments'));
      batch.set(ref, {
        ...s,
        filledSlots: 0,
        banner: '',
        rules: 'Ryden & Double Vector Ban · No Teaming · No Hackers',
        status: 'open',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'tournaments');
  }
}

export interface PendingRegistrationMeta {
  name: string;
  firstName: string;
  lastName: string;
  mobile: string;
  ign: string;
  ffuid: string;
  refCode?: string;
}

const pendingRegKey = (uid: string) => `ag_pending_reg_${uid}`;

export function formatAuthError(
  err: unknown,
  options?: { isAdminContext?: boolean; providerLabel?: string }
): string {
  const code = (err as { code?: string })?.code || '';
  const providerLabel = options?.providerLabel || 'Email/password';
  switch (code) {
    case 'auth/operation-not-allowed':
      if (options?.isAdminContext) {
        return 'Email/Password sign-in is disabled in Firebase Console for this project. Tap "Continue with Google" below for instant access, or enable Email/Password under Authentication → Sign-in method.';
      }
      return `${providerLabel} login is unavailable right now. Please tap "Continue with Google" below for instant access.`;
    case 'auth/operation-not-supported-in-this-environment':
      return 'This in-app browser blocked sign-in. Tap "Open App in New Browser Tab" or open this link in Chrome/Safari.';
    case 'auth/disallowed-useragent':
      return 'Google Sign-In is blocked inside an embedded Android WebView. Use Email & Password login, open in Chrome, or enable TWA / Chrome Custom Tabs in your APK Connector.';
    case 'auth/invalid-oauth-provider':
    case 'auth/invalid-provider-id':
      if (options?.isAdminContext) {
        return 'Discord OIDC provider (oidc.discord) is not configured in Firebase Console yet. Enable OpenID Connect with provider ID oidc.discord in Firebase Authentication, or use Continue with Google.';
      }
      return 'Discord login is unavailable right now. Please tap "Continue with Google" below for instant access.';
    case 'auth/popup-blocked':
      return 'Sign-in popup was blocked by your browser. Allow popups or tap "Open App in New Browser Tab" and try again.';
    case 'auth/cancelled-popup-request':
      return 'A sign-in popup is already open. Complete or close it and try again.';
    case 'auth/unauthorized-domain':
      return 'This domain is not yet authorized in Firebase Console > Authentication > Settings > Authorized domains.';
    case 'auth/network-request-failed':
      return 'Network error during sign-in. Check your connection and try again.';
    case 'auth/email-already-in-use':
      return 'This email is already registered. Please sign in instead.';
    case 'auth/invalid-email':
      return 'Please enter a valid email address.';
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Invalid email or password.';
    case 'auth/weak-password':
      return 'Password must be at least 6 characters.';
    case 'auth/requires-recent-login':
      return 'For security, please log out and sign back in before completing this action.';
    case 'auth/account-exists-with-different-credential':
      return 'An account already exists with this email using Google or another sign-in method. Please tap "Continue with Google" below.';
    case 'auth/popup-closed-by-user':
      return 'Sign-in window was closed before completing.';
    case 'auth/user-disabled':
      return 'This account has been disabled by an administrator.';
    case 'auth/too-many-requests':
      return 'Too many attempts. Please wait a moment and try again.';
    default: {
      const msg = err instanceof Error ? err.message : '';
      if (msg.toLowerCase().includes('disallowed_useragent')) {
        return 'Google Sign-In is blocked inside an embedded Android WebView. Use Email & Password login, open in Chrome, or enable TWA / Chrome Custom Tabs in your APK Connector.';
      }
      return msg || 'Authentication failed.';
    }
  }
}

export async function validatePromoCode(rawCode: string): Promise<'valid' | 'invalid'> {
  const code = rawCode.trim().toUpperCase();
  if (!/^[A-Z0-9]{4,16}$/.test(code)) return 'invalid';
  try {
    const snap = await getDoc(doc(db, 'referralCodes', code));
    return snap.exists() ? 'valid' : 'invalid';
  } catch {
    return 'invalid';
  }
}

export async function registerPlayerWithEmail(
  input: {
    firstName: string;
    lastName: string;
    mobile: string;
    ign?: string;
    ffuid?: string;
    email: string;
    password: string;
    refCode?: string;
  },
  registrationOpen: boolean
): Promise<User> {
  if (!registrationOpen) {
    throw new Error('New player registrations are currently closed.');
  }
  const cleanFirst = input.firstName.trim().slice(0, 40);
  const cleanLast = input.lastName.trim().slice(0, 40);
  const fullName = `${cleanFirst} ${cleanLast}`.trim().slice(0, 80) || 'Player';
  const cleanIgn = (input.ign || cleanFirst || fullName).trim().slice(0, 60);
  const cleanFfuid = (input.ffuid || '').trim().slice(0, 20);
  const cleanMobile = input.mobile.trim().slice(0, 20);
  const cleanRef = (input.refCode || '').trim().toUpperCase();

  const cred = await createUserWithEmailAndPassword(auth, input.email.trim(), input.password);
  await updateProfile(cred.user, { displayName: fullName });
  try {
    localStorage.setItem(
      pendingRegKey(cred.user.uid),
      JSON.stringify({
        name: fullName,
        firstName: cleanFirst,
        lastName: cleanLast,
        mobile: cleanMobile,
        ign: cleanIgn,
        ffuid: cleanFfuid,
        refCode: cleanRef,
      } satisfies PendingRegistrationMeta)
    );
  } catch {
    // Ignore storage issues
  }
  await sendEmailVerification(cred.user).catch(() => {});
  return cred.user;
}

export async function loginPlayerWithEmail(email: string, password: string): Promise<User> {
  const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
  return cred.user;
}

export async function sendResetPassword(email: string): Promise<void> {
  await sendPasswordResetEmail(auth, email.trim());
}

const inFlightProfileEnsures = new Map<string, Promise<UserProfile | null>>();

export function ensureUserProfile(
  fbUser: User,
  registrationOpen: boolean,
  refUserBonus = 10,
  refOwnerBonus = 10
): Promise<UserProfile | null> {
  const existingCall = inFlightProfileEnsures.get(fbUser.uid);
  if (existingCall) {
    return existingCall;
  }

  const run = ensureUserProfileInternal(fbUser, registrationOpen, refUserBonus, refOwnerBonus).finally(
    () => {
      inFlightProfileEnsures.delete(fbUser.uid);
    }
  );
  inFlightProfileEnsures.set(fbUser.uid, run);
  return run;
}

const cachedProfileKey = (uid: string) => `ag_cached_profile_${uid}`;

export function cacheProfileLocally(profile: UserProfile): void {
  if (!profile?.uid) return;
  try {
    localStorage.setItem(cachedProfileKey(profile.uid), JSON.stringify(profile));
  } catch {
    // Ignore storage quota errors
  }
}

export function readCachedProfileLocally(uid: string): UserProfile | null {
  if (!uid) return null;
  try {
    const raw = localStorage.getItem(cachedProfileKey(uid));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as UserProfile;
    return parsed && parsed.uid === uid ? parsed : null;
  } catch {
    return null;
  }
}

export function clearCachedProfileLocally(uid?: string | null): void {
  if (!uid) return;
  try {
    localStorage.removeItem(cachedProfileKey(uid));
  } catch {
    // Ignore
  }
}

export function createLoginEventId(prefix = 'le'): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

async function ensureUserProfileInternal(
  fbUser: User,
  registrationOpen: boolean,
  refUserBonus = 10,
  refOwnerBonus = 10
): Promise<UserProfile | null> {
  const userPath = `users/${fbUser.uid}`;
  const userRef = doc(db, 'users', fbUser.uid);
  const lbRef = doc(db, 'leaderboard', fbUser.uid);

  const tokenRes = await fbUser.getIdTokenResult().catch(() => null);

  let snap;
  try {
    snap = await getDoc(userRef);
  } catch (error) {
    const msg = error instanceof Error ? error.message.toLowerCase() : '';
    const isOfflineErr =
      (typeof navigator !== 'undefined' && !navigator.onLine) ||
      msg.includes('offline') ||
      msg.includes('unavailable') ||
      msg.includes('network');
    if (isOfflineErr) {
      const cached = readCachedProfileLocally(fbUser.uid);
      if (cached) {
        return cached;
      }
    }
    handleFirestoreError(error, OperationType.GET, userPath);
  }

  if (snap.exists()) {
    const existing = snap.data() as Partial<UserProfile>;
    const repairPayload = buildUserRepairPayload(existing, fbUser.uid, fbUser);
    if (repairPayload) {
      await updateDoc(userRef, {
        ...repairPayload,
        updatedAt: serverTimestamp(),
      }).catch(() => {});
      if (typeof repairPayload.refCode === 'string' && repairPayload.refCode) {
        await setDoc(doc(db, 'referralCodes', repairPayload.refCode), {
          code: repairPayload.refCode,
          ownerUid: fbUser.uid,
          ownerIgn: String(repairPayload.ign || existing.ign || 'Player').slice(0, 60),
          createdAt: serverTimestamp(),
        }).catch(() => {});
      }
    }
    let currentProfile = {
      ...existing,
      ...(repairPayload || {}),
    } as UserProfile;

    const resetApplied = await expireUserCoinsIfDue(fbUser.uid);
    if (resetApplied) {
      currentProfile = {
        ...currentProfile,
        coins: 0,
        winningCoins: 0,
        watchCoins: 0,
        coinClaimedAtMs: 0,
        coinExpiresAtMs: 0,
      };
    }

    const lbSnap = await getDoc(lbRef).catch(() => null);
    if (lbSnap && !lbSnap.exists()) {
      await setDoc(lbRef, {
        uid: existing.uid || fbUser.uid,
        ign: existing.ign || 'Player',
        matchesPlayed: 0,
        totalKills: 0,
        rewardsEarned: 0,
        updatedAt: serverTimestamp(),
      }).catch(() => {});
    }
    return currentProfile;
  }

  if (!registrationOpen && !isAdminEmail(fbUser.email)) {
    return null;
  }

  let pending: PendingRegistrationMeta | null = null;
  try {
    const raw = localStorage.getItem(pendingRegKey(fbUser.uid));
    if (raw) {
      pending = JSON.parse(raw) as PendingRegistrationMeta;
      localStorage.removeItem(pendingRegKey(fbUser.uid));
    }
  } catch {
    pending = null;
  }

  const fallbackName = (fbUser.displayName || fbUser.email?.split('@')[0] || 'Player').trim().slice(0, 80) || 'Player';
  const nameParts = fallbackName.split(/\s+/);
  const firstName = (pending?.firstName || nameParts[0] || 'Player').trim().slice(0, 40) || 'Player';
  const lastName = (pending?.lastName || nameParts.slice(1).join(' ') || '').trim().slice(0, 40);
  const displayName = (pending?.name || `${firstName} ${lastName}`.trim() || 'Player').trim().slice(0, 80) || 'Player';
  const ign = (pending?.ign || firstName || displayName || 'Player').trim().slice(0, 60) || 'Player';
  const ffuid = (pending?.ffuid || '').trim().slice(0, 20);
  const mobile = (pending?.mobile || '').trim().slice(0, 20);
  const refCode = makeRefCode();
  const tokenEmailRaw = tokenRes?.claims?.email;
  const tokenEmail =
    typeof tokenEmailRaw === 'string' && tokenEmailRaw.trim().length >= 3
      ? tokenEmailRaw.trim().slice(0, 120)
      : '';
  const fbUserEmail = (fbUser.email || '').trim().slice(0, 120);
  const userEmail = tokenEmail || (fbUserEmail.length >= 3 ? fbUserEmail : '') || `${fbUser.uid}@player.agbattle`;
  const tokenVerified =
    typeof tokenRes?.claims?.email_verified === 'boolean'
      ? tokenRes.claims.email_verified
      : Boolean(fbUser.emailVerified);

  const usernameBase = (ign || userEmail.split('@')[0] || 'player')
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, '')
    .slice(0, 24) || `player${fbUser.uid.slice(0, 5)}`;

  const newProfile: Omit<UserProfile, 'createdAt' | 'updatedAt'> = {
    uid: fbUser.uid,
    name: displayName,
    firstName,
    lastName,
    username: usernameBase,
    mobile,
    registeredPhone: mobile,
    ign,
    ffuid,
    email: userEmail,
    authMethod: detectAuthMethod(fbUser),
    coins: 0,
    winningCoins: 0,
    totalCoinsEarned: 0,
    totalCoinsSpent: 0,
    banned: false,
    accountStatus: 'active',
    verified: tokenVerified,
    refCode,
    refBy: '',
    lastRefClaimId: '',
    matchesPlayed: 0,
    tournamentsWon: 0,
    totalKills: 0,
    rewardsEarned: 0,
    loginCount: 0,
    sessionStatus: 'online',
    importanceNotice: true,
    dailyStreak: 0,
    spinsUsedToday: 0,
    adsWatchedToday: 0,
    watchCoins: 0,
  };

  try {
    await setDoc(userRef, {
      ...newProfile,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    const afterSnap = await getDoc(userRef).catch(() => null);
    if (afterSnap && afterSnap.exists()) {
      return afterSnap.data() as UserProfile;
    }
    handleFirestoreError(error, OperationType.CREATE, userPath);
  }

  await setDoc(doc(db, 'referralCodes', refCode), {
    code: refCode,
    ownerUid: fbUser.uid,
    ownerIgn: newProfile.ign,
    createdAt: serverTimestamp(),
  }).catch(() => {});

  const existingLbSnap = await getDoc(lbRef).catch(() => null);
  if (!existingLbSnap || !existingLbSnap.exists()) {
    await setDoc(lbRef, {
      uid: fbUser.uid,
      ign: newProfile.ign,
      matchesPlayed: 0,
      totalKills: 0,
      rewardsEarned: 0,
      updatedAt: serverTimestamp(),
    }).catch(() => {});
  }

  if (pending?.refCode) {
    try {
      const res = await applyReferralCode(
        newProfile as UserProfile,
        pending.refCode,
        refUserBonus,
        refOwnerBonus
      );
      if (res === 'ok') {
        return {
          ...(newProfile as UserProfile),
          refBy: pending.refCode,
          coins: refUserBonus,
        };
      }
    } catch {
      // Never block app entry if optional registration referral fails
    }
  }

  return newProfile as UserProfile;
}

export async function updateFullUserProfile(
  uid: string,
  payload: {
    firstName: string;
    lastName: string;
    mobile: string;
    ign: string;
    ffuid: string;
    bio?: string;
    selectedFrame?: string;
    selectedTitle?: string;
    photoUrl?: string | null;
  }
): Promise<void> {
  const path = `users/${uid}`;
  const cleanFirst = payload.firstName.trim().slice(0, 40);
  const cleanLast = payload.lastName.trim().slice(0, 40);
  const fullName = (`${cleanFirst} ${cleanLast}`.trim() || payload.ign.trim() || 'Player').slice(0, 80);
  const cleanIgn = payload.ign.trim().slice(0, 60) || fullName.slice(0, 60) || 'Player';
  const cleanMobile = payload.mobile.trim().slice(0, 20);
  const profilePatch: Record<string, unknown> = {
    name: fullName,
    firstName: cleanFirst,
    lastName: cleanLast,
    mobile: cleanMobile,
    registeredPhone: cleanMobile,
    ign: cleanIgn,
    ffuid: payload.ffuid.trim().slice(0, 20),
    updatedAt: serverTimestamp(),
  };
  if (typeof payload.bio === 'string') {
    profilePatch.bio = payload.bio.trim().slice(0, 160);
  }
  if (typeof payload.selectedFrame === 'string' && ALLOWED_FRAME_IDS.includes(payload.selectedFrame)) {
    profilePatch.selectedFrame = payload.selectedFrame;
  }
  if (typeof payload.selectedTitle === 'string' && ALLOWED_TITLE_IDS.includes(payload.selectedTitle)) {
    profilePatch.selectedTitle = payload.selectedTitle;
  }
  if (payload.photoUrl === null) {
    profilePatch.photoUrl = '';
  } else if (typeof payload.photoUrl === 'string' && payload.photoUrl.trim()) {
    const cleanPhoto = payload.photoUrl.trim();
    if (!isValidCustomPhotoUrl(cleanPhoto)) {
      throw new Error('Invalid avatar image. Please upload a JPG, PNG, or WEBP under 300KB.');
    }
    profilePatch.photoUrl = cleanPhoto;
  }
  try {
    await runWithUserRepair(uid, () => updateDoc(doc(db, 'users', uid), profilePatch));
    await updateDoc(doc(db, 'leaderboard', uid), {
      ign: cleanIgn,
      updatedAt: serverTimestamp(),
    }).catch(() => {});
    void recordUserActivity({
      userId: uid,
      username: cleanIgn || fullName,
      email: auth.currentUser?.email || `${uid}@player.agbattle`,
      eventType: 'profile_updated',
      title: 'Profile Updated',
      details: `Updated IGN (${cleanIgn})${cleanMobile ? ' & contact phone' : ''}`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateImportanceNotice(uid: string, enabled: boolean): Promise<void> {
  const path = `users/${uid}`;
  try {
    const patch = {
      importanceNotice: Boolean(enabled),
      updatedAt: serverTimestamp(),
    };
    await runWithUserRepair(uid, () => updateDoc(doc(db, 'users', uid), patch));
    void recordUserActivity({
      userId: uid,
      username: auth.currentUser?.displayName || 'Player',
      email: auth.currentUser?.email || `${uid}@player.agbattle`,
      eventType: 'settings_changed',
      title: 'Notification Preference Changed',
      details: `Importance notices turned ${enabled ? 'ON' : 'OFF'}`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function changePlayerPassword(
  user: User,
  currentPassword: string,
  newPassword: string
): Promise<void> {
  if (!user.email) {
    throw new Error('Account has no email associated.');
  }
  const hasPasswordProvider = user.providerData.some((p) => p.providerId === 'password');
  if (!hasPasswordProvider) {
    throw new Error('Your account uses Google/Facebook/Discord login and does not use a password.');
  }
  const credential = EmailAuthProvider.credential(user.email, currentPassword);
  await reauthenticateWithCredential(user, credential);
  await updatePassword(user, newPassword);
  await updateDoc(doc(db, 'users', user.uid), {
    forcePasswordReset: false,
    updatedAt: serverTimestamp(),
  }).catch(() => {});
  void recordUserActivity({
    userId: user.uid,
    username: user.displayName || user.email.split('@')[0] || 'Player',
    email: user.email,
    eventType: 'password_changed',
    title: 'Password Updated',
    details: 'User completed password update via security verification',
  });
}

export async function confirmForcedPasswordResetViaEmail(user: User): Promise<void> {
  await sendPasswordResetEmail(auth, (user.email || '').trim());
  await updateDoc(doc(db, 'users', user.uid), {
    passwordResetRequestedAtMs: Date.now(),
    updatedAt: serverTimestamp(),
  }).catch(() => {});
}

export async function deleteMyPlayerAccount(
  user: User,
  profile?: UserProfile | null,
  sessionId?: string
): Promise<void> {
  const uid = user.uid;
  const nowMs = Date.now();
  const safeUsername = (profile?.username || profile?.ign || user.displayName || 'Player').slice(0, 60);
  const safeEmail = (profile?.email || user.email || `${uid}@player.agbattle`).slice(0, 120);

  await updateDoc(doc(db, 'users', uid), {
    accountStatus: 'deleted',
    deletedAtMs: nowMs,
    banned: true,
    banReason: 'Account deleted by user',
    sessionStatus: 'logged_out',
    lastLogoutAtMs: nowMs,
    lastSeenMs: nowMs,
    updatedAt: serverTimestamp(),
  }).catch(() => {});

  if (sessionId) {
    await updateDoc(doc(db, 'userSessions', sessionId), {
      status: 'logged_out',
      endedAtMs: nowMs,
      note: 'User deleted account',
      updatedAt: serverTimestamp(),
    }).catch(() => {});
  }

  await recordUserActivity({
    userId: uid,
    username: safeUsername,
    email: safeEmail,
    eventType: 'account_deleted',
    title: 'Account Deleted by User',
    details: 'Player confirmed permanent account deletion; status marked Deleted for audit compliance.',
    sessionId,
  });

  await deleteDoc(doc(db, 'leaderboard', uid)).catch(() => {});
  await deleteUser(user);
}

export async function applyReferralCode(
  user: UserProfile,
  rawCode: string,
  refUserBonus: number,
  refOwnerBonus: number
): Promise<'ok' | 'invalid' | 'used' | 'self'> {
  const code = rawCode.trim().toUpperCase();
  if (!code || !/^[A-Z0-9]{4,16}$/.test(code)) return 'invalid';
  if (user.refBy) return 'used';
  if (code === user.refCode) return 'self';

  try {
    await expireUserCoinsIfDue(user.uid);
    const codeSnap = await getDoc(doc(db, 'referralCodes', code));
    if (!codeSnap.exists()) return 'invalid';
    const data = codeSnap.data() as { ownerUid: string; code: string };
    if (data.ownerUid === user.uid) return 'self';

    const userSnap = await getDoc(doc(db, 'users', user.uid));
    const latestUser = userSnap.exists() ? (userSnap.data() as UserProfile) : user;
    const nowMs = Date.now();
    const expired = isUserCoinBalanceExpired(latestUser, nowMs - 300000);
    const rawBaseCoins = Number(latestUser.coins);
    const baseCoins = expired ? 0 : (Number.isFinite(rawBaseCoins) && rawBaseCoins >= 0 ? rawBaseCoins : 0);

    await runWithUserRepair(user.uid, async () => {
      const batch = writeBatch(db);
      const userUpdate: Record<string, unknown> = {
        refBy: code,
        coins: baseCoins + refUserBonus,
        updatedAt: serverTimestamp(),
      };
      if (expired) {
        userUpdate.winningCoins = 0;
        userUpdate.watchCoins = 0;
      }
      if (refUserBonus > 0) {
        userUpdate.coinClaimedAtMs = nowMs;
        userUpdate.coinExpiresAtMs = nowMs + COIN_EXPIRATION_MS;
      }
      batch.update(doc(db, 'users', user.uid), userUpdate);
      batch.set(doc(db, 'referralClaims', user.uid), {
        claimerUid: user.uid,
        ownerUid: data.ownerUid,
        code,
        referrerBonus: refOwnerBonus,
        claimedByReferrer: false,
        createdAt: serverTimestamp(),
      });
      await batch.commit();
    });
    return 'ok';
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `referralCodes/${code}`);
  }
}

export async function claimReferralBonus(
  user: UserProfile,
  claim: ReferralClaim,
  refOwnerBonus: number
): Promise<void> {
  try {
    await expireUserCoinsIfDue(user.uid);
    const userSnap = await getDoc(doc(db, 'users', user.uid));
    const latestUser = userSnap.exists() ? (userSnap.data() as UserProfile) : user;
    const nowMs = Date.now();
    const expired = isUserCoinBalanceExpired(latestUser, nowMs - 300000);
    const rawBaseCoins = Number(latestUser.coins);
    const baseCoins = expired ? 0 : (Number.isFinite(rawBaseCoins) && rawBaseCoins >= 0 ? rawBaseCoins : 0);

    await runWithUserRepair(user.uid, async () => {
      const batch = writeBatch(db);
      batch.update(doc(db, 'referralClaims', claim.id), {
        claimedByReferrer: true,
      });
      const userUpdate: Record<string, unknown> = {
        coins: baseCoins + refOwnerBonus,
        lastRefClaimId: claim.id,
        updatedAt: serverTimestamp(),
      };
      if (expired) {
        userUpdate.winningCoins = 0;
        userUpdate.watchCoins = 0;
      }
      if (refOwnerBonus > 0) {
        userUpdate.coinClaimedAtMs = nowMs;
        userUpdate.coinExpiresAtMs = nowMs + COIN_EXPIRATION_MS;
      }
      batch.update(doc(db, 'users', user.uid), userUpdate);
      await batch.commit();
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `referralClaims/${claim.id}`);
  }
}

/* ==================== DAILY TASKS / SPIN & WIN / WATCH & EARN ==================== */

function buildUserRepairPayload(
  existing: Partial<UserProfile>,
  targetUid: string,
  fbUser: User | null
): Record<string, unknown> | null {
  const repair: Record<string, unknown> = {};
  const uid = targetUid || (typeof existing.uid === 'string' ? existing.uid : '') || fbUser?.uid || '';
  const matchingFbUser = fbUser && (!uid || fbUser.uid === uid) ? fbUser : null;
  const fallbackName = (
    (typeof existing.name === 'string' ? existing.name : '') ||
    (typeof existing.ign === 'string' ? existing.ign : '') ||
    matchingFbUser?.displayName ||
    matchingFbUser?.email?.split('@')[0] ||
    'Player'
  )
    .trim()
    .slice(0, 80) || 'Player';
  const validRefCode =
    typeof existing.refCode === 'string' && /^[A-Z0-9]{4,16}$/.test(existing.refCode);

  if ((!existing.uid || existing.uid !== uid) && uid) repair.uid = uid;
  if (typeof existing.name !== 'string' || !existing.name.trim() || existing.name.length > 80) {
    repair.name = fallbackName;
  }
  if (typeof existing.ign !== 'string' || !existing.ign.trim() || existing.ign.length > 60) {
    repair.ign = fallbackName.slice(0, 60) || 'Player';
  }
  if (typeof existing.ffuid !== 'string' || existing.ffuid.length > 20) {
    repair.ffuid = typeof existing.ffuid === 'string' ? existing.ffuid.slice(0, 20) : '';
  }
  if (
    typeof existing.email !== 'string' ||
    existing.email.trim().length < 3 ||
    existing.email.length > 120
  ) {
    repair.email =
      (matchingFbUser?.email || '').trim().slice(0, 120) || `${uid || 'user'}@player.agbattle`;
  }
  if (
    typeof existing.coins !== 'number' ||
    !Number.isFinite(existing.coins) ||
    existing.coins < 0 ||
    existing.coins > 10000000
  ) {
    repair.coins = 0;
  }
  if (
    'winningCoins' in existing &&
    (typeof existing.winningCoins !== 'number' ||
      !Number.isFinite(existing.winningCoins) ||
      existing.winningCoins < 0 ||
      existing.winningCoins > 10000000)
  ) {
    repair.winningCoins = 0;
  }
  if (typeof existing.banned !== 'boolean') repair.banned = false;
  if (!validRefCode) repair.refCode = makeRefCode();
  if ('refBy' in existing && (typeof existing.refBy !== 'string' || existing.refBy.length > 128)) {
    repair.refBy = '';
  }
  if (
    'lastRefClaimId' in existing &&
    (typeof existing.lastRefClaimId !== 'string' || existing.lastRefClaimId.length > 128)
  ) {
    repair.lastRefClaimId = '';
  }
  if (
    'createdAt' in existing &&
    existing.createdAt !== undefined &&
    !(existing.createdAt instanceof Timestamp)
  ) {
    repair.createdAt = serverTimestamp();
  }

  const optionalStringLimits: Array<[keyof UserProfile, number]> = [
    ['username', 40],
    ['firstName', 40],
    ['lastName', 40],
    ['mobile', 20],
    ['registeredPhone', 20],
    ['photoUrl', 300000],
    ['bio', 160],
    ['lastDailyLoginDate', 16],
    ['lastCheckInDate', 16],
    ['lastSpinDate', 16],
    ['lastAdDate', 16],
    ['adsBonusClaimDate', 16],
    ['joinTaskClaimDate', 16],
    ['playTaskClaimDate', 16],
    ['lastRewardLogId', 128],
    ['lastWithdrawalId', 128],
    ['lastLoginEventId', 128],
    ['currentSessionId', 128],
    ['suspiciousReason', 240],
    ['cameraConsentPurpose', 100],
    ['banReason', 300],
    ['bannedBy', 120],
    ['deviceType', 40],
    ['deviceModel', 60],
    ['osName', 40],
    ['browserName', 40],
    ['appVersion', 32],
    ['approxRegion', 80],
    ['ipAddress', 64],
    ['geoCountry', 80],
    ['geoState', 80],
    ['geoCity', 80],
    ['isp', 120],
    ['deviceSignature', 80],
  ];
  for (const [key, maxLen] of optionalStringLimits) {
    if (key in existing) {
      const val = existing[key];
      if (typeof val !== 'string' || val.length > maxLen) {
        repair[key] = typeof val === 'string' ? val.slice(0, maxLen) : '';
      }
    }
  }
  const allowedFrames = ['classic', 'electric_cyan', 'gold_champion', 'ember_strike', 'royal_violet', 'emerald_pro'];
  if ('selectedFrame' in existing && (typeof existing.selectedFrame !== 'string' || !allowedFrames.includes(existing.selectedFrame))) {
    repair.selectedFrame = 'classic';
  }
  const allowedTitles = ['competitor', 'sharpshooter', 'squad_leader', 'clutch_specialist', 'rising_star', 'veteran'];
  if ('selectedTitle' in existing && (typeof existing.selectedTitle !== 'string' || !allowedTitles.includes(existing.selectedTitle))) {
    repair.selectedTitle = 'competitor';
  }

  const optionalNumberLimits: Array<[keyof UserProfile, number]> = [
    ['totalCoinsEarned', 100000000],
    ['totalCoinsSpent', 100000000],
    ['matchesPlayed', 100000],
    ['tournamentsWon', 100000],
    ['totalKills', 1000000],
    ['rewardsEarned', 10000000],
    ['loginCount', 10000000],
    ['lastLoginAtMs', 9999999999999],
    ['lastLogoutAtMs', 9999999999999],
    ['lastSeenMs', 9999999999999],
    ['lastActiveAtMs', 9999999999999],
    ['currentSessionStartMs', 9999999999999],
    ['banUntilMs', 9999999999999],
    ['sessionRevokedAtMs', 9999999999999],
    ['passwordResetRequestedAtMs', 9999999999999],
    ['deactivatedAtMs', 9999999999999],
    ['deletedAtMs', 9999999999999],
    ['cameraLastActiveAtMs', 9999999999999],
    ['cameraLastConnectedAtMs', 9999999999999],
    ['dailyStreak', 365],
    ['spinsUsedToday', 50],
    ['adsWatchedToday', 100],
    ['watchCoins', 1000000],
    ['watchCoinsExpiresMs', 9999999999999],
    ['coinClaimedAtMs', 9999999999999],
    ['coinExpiresAtMs', 9999999999999],
  ];
  for (const [key, maxVal] of optionalNumberLimits) {
    if (key in existing) {
      const val = existing[key];
      if (typeof val !== 'number' || !Number.isFinite(val) || val < 0 || val > maxVal) {
        repair[key] = 0;
      }
    }
  }

  if ('importanceNotice' in existing && typeof existing.importanceNotice !== 'boolean') {
    repair.importanceNotice = true;
  }
  if ('spinDoubleActive' in existing && typeof existing.spinDoubleActive !== 'boolean') {
    repair.spinDoubleActive = false;
  }
  if ('verified' in existing && typeof existing.verified !== 'boolean') {
    repair.verified = Boolean(matchingFbUser?.emailVerified);
  }
  if ('forcePasswordReset' in existing && typeof existing.forcePasswordReset !== 'boolean') {
    repair.forcePasswordReset = false;
  }
  if ('suspiciousFlag' in existing && typeof existing.suspiciousFlag !== 'boolean') {
    repair.suspiciousFlag = false;
  }
  if ('cameraConsentGranted' in existing && typeof existing.cameraConsentGranted !== 'boolean') {
    repair.cameraConsentGranted = false;
  }
  if ('cameraSharingEnabled' in existing && typeof existing.cameraSharingEnabled !== 'boolean') {
    repair.cameraSharingEnabled = false;
  }
  if ('cameraSessionActive' in existing && typeof existing.cameraSessionActive !== 'boolean') {
    repair.cameraSessionActive = false;
  }
  if (
    'accountStatus' in existing &&
    !['active', 'suspended', 'banned', 'restricted', 'deactivated', 'deleted'].includes(
      String(existing.accountStatus)
    )
  ) {
    repair.accountStatus = existing.banned ? 'banned' : 'active';
  }
  if (
    'sessionStatus' in existing &&
    !['online', 'idle', 'logged_out', 'expired', 'revoked'].includes(String(existing.sessionStatus))
  ) {
    repair.sessionStatus = 'online';
  }
  if (
    'authMethod' in existing &&
    !['google', 'email', 'phone', 'facebook', 'discord'].includes(String(existing.authMethod))
  ) {
    repair.authMethod = matchingFbUser ? detectAuthMethod(matchingFbUser) : 'email';
  }
  if (
    'cameraType' in existing &&
    !['front', 'back', 'screen'].includes(String(existing.cameraType))
  ) {
    repair.cameraType = 'front';
  }
  if (
    'cameraSharingStatus' in existing &&
    ![
      'Sharing Active',
      'Sharing Stopped',
      'Permission Denied',
      'Device Offline',
      'Stream Disconnected',
    ].includes(String(existing.cameraSharingStatus))
  ) {
    repair.cameraSharingStatus = 'Sharing Stopped';
  }

  return Object.keys(repair).length > 0 ? repair : null;
}

export function isPermissionDeniedError(err: unknown): boolean {
  const code = (err as { code?: string } | null)?.code;
  if (code === 'permission-denied') return true;
  const msg = err instanceof Error ? err.message : String(err || '');
  return msg.toLowerCase().includes('permission');
}

export async function repairUserProfileIfNeeded(uid: string): Promise<boolean> {
  if (!uid) return false;
  const userRef = doc(db, 'users', uid);
  const snap = await getDocFromServer(userRef)
    .catch(() => getDoc(userRef))
    .catch(() => null);
  if (!snap || !snap.exists()) return false;
  const existing = snap.data() as Partial<UserProfile>;
  const repair = buildUserRepairPayload(existing, uid, auth.currentUser);
  if (!repair) return false;
  await updateDoc(userRef, {
    ...repair,
    updatedAt: serverTimestamp(),
  });
  if (typeof repair.refCode === 'string' && repair.refCode) {
    await setDoc(doc(db, 'referralCodes', repair.refCode), {
      code: repair.refCode,
      ownerUid: uid,
      ownerIgn: String(repair.ign || existing.ign || 'Player').slice(0, 60),
      createdAt: serverTimestamp(),
    }).catch(() => {});
  }
  return true;
}

export async function runWithUserRepair<T>(
  uid: string,
  fn: () => Promise<T>
): Promise<T> {
  try {
    return await fn();
  } catch (firstErr) {
    if (isPermissionDeniedError(firstErr)) {
      const repaired = await repairUserProfileIfNeeded(uid).catch(() => false);
      if (repaired) {
        return await fn();
      }
    }
    throw firstErr;
  }
}

async function runRewardClaimTransaction(params: {
  uid: string;
  logId: string;
  type: RewardLogType;
  amount: number;
  label: string;
  dayKey: string;
  dailyLimit?: number;
  buildUserUpdates: (current: UserProfile) => Record<string, unknown>;
  resolveClaim?: (current: UserProfile) => {
    amount?: number;
    label?: string;
    updates: Record<string, unknown>;
  };
}): Promise<{
  nextTotalRewards: number;
  playerIgn: string;
  playerMatches: number;
  playerKills: number;
  logId: string;
  awardedAmount: number;
  finalLabel: string;
}> {
  const { uid, logId, type, amount, label, dayKey, dailyLimit, buildUserUpdates, resolveClaim } =
    params;
  const activeUid = auth.currentUser?.uid || uid;
  let nextTotalRewards = amount;
  let playerIgn = 'Player';
  let playerMatches = 0;
  let playerKills = 0;
  let finalLogId = logId;
  let awardedAmount = amount;
  let finalLabel = label;

  await runTransaction(db, async (tx) => {
    const userRef = doc(db, 'users', activeUid);
    const userSnap = await tx.get(userRef);

    if (!userSnap.exists()) throw new Error('Player profile not found.');

    const uData = userSnap.data() as UserProfile;
    if (uData.banned) throw new Error('Your account is banned.');

    let chosenLogId = logId;
    if (type === 'spin_win') {
      const safeSpinLimit = Math.max(1, Math.min(50, Math.floor(Number(dailyLimit) || 3)));
      const uSpinsToday =
        uData.lastSpinDate === dayKey ? Math.max(0, Math.floor(Number(uData.spinsUsedToday) || 0)) : 0;
      if (uSpinsToday >= safeSpinLimit) {
        throw new Error('No free spins left today. Come back tomorrow!');
      }
      const primarySuffix = uSpinsToday + 1;
      const candidateA = `spin_${dayKey}_${primarySuffix}`;
      const randomB = Math.min(999, Math.max(100, ((Date.now() + primarySuffix * 37) % 890) + 100));
      const randomC = Math.min(999, Math.max(100, Math.floor(Math.random() * 890) + 100));
      const randomD = randomC >= 990 ? randomC - 13 : randomC + 9;
      const candidates = Array.from(
        new Set([
          candidateA,
          logId,
          `spin_${dayKey}_${randomB}`,
          `spin_${dayKey}_${randomC}`,
          `spin_${dayKey}_${randomD}`,
        ])
      ).filter((id) => id && id !== uData.lastRewardLogId);

      const candidateSnaps = await Promise.all(
        candidates.map((id) => tx.get(doc(db, 'users', activeUid, 'rewardLogs', id)))
      );
      const freeIdx = candidateSnaps.findIndex((s) => !s.exists());
      if (freeIdx < 0) {
        throw new Error('Daily spin log limit reached. Please retry in a moment.');
      }
      chosenLogId = candidates[freeIdx];
    } else if (type === 'watch_ad' || type === 'rewarded_interstitial') {
      const safeAdLimit = Math.max(1, Math.min(50, Math.floor(Number(dailyLimit) || 6)));
      const uAdsToday =
        uData.lastAdDate === dayKey ? Math.max(0, Math.floor(Number(uData.adsWatchedToday) || 0)) : 0;
      if (uAdsToday >= safeAdLimit) {
        throw new Error(`Daily limit of ${safeAdLimit} ads reached. Come back tomorrow!`);
      }
      const prefix = type === 'rewarded_interstitial' ? 'rewarded_interstitial' : 'watch_ad';
      const nextAdSlot = uAdsToday + 1;
      const r1 = Math.min(999, Math.max(100, Math.floor(Math.random() * 890) + 100));
      const adCandidates = Array.from(
        new Set([`${prefix}_${dayKey}_${nextAdSlot}`, `${prefix}_${dayKey}_${Math.min(999, nextAdSlot + 100)}`, `${prefix}_${dayKey}_${r1}`])
      ).filter((id) => id && id !== uData.lastRewardLogId);
      const adSnaps = await Promise.all(
        adCandidates.map((id) => tx.get(doc(db, 'users', activeUid, 'rewardLogs', id)))
      );
      const freeAdIdx = adSnaps.findIndex((s) => !s.exists());
      if (freeAdIdx < 0) throw new Error('Already claimed today.');
      chosenLogId = adCandidates[freeAdIdx];
    } else {
      const logRef = doc(db, 'users', activeUid, 'rewardLogs', chosenLogId);
      const logSnap = await tx.get(logRef);
      if (logSnap.exists()) throw new Error('Already claimed today.');
    }

    finalLogId = chosenLogId;
    const logRef = doc(db, 'users', activeUid, 'rewardLogs', chosenLogId);

    const nowMs = Date.now();
    // Only reset expired coins inside reward tx if >5 min past expiry (expireUserCoinsIfDue handles exact expiry)
    const expired = isUserCoinBalanceExpired(uData, nowMs - 300000);
    const effectiveUser: UserProfile = expired
      ? { ...uData, coins: 0, winningCoins: 0, watchCoins: 0 }
      : uData;

    const resolved = resolveClaim
      ? resolveClaim(effectiveUser)
      : { amount, label, updates: buildUserUpdates(effectiveUser) };
    const extraUpdates = resolved.updates;
    const txAmount =
      typeof resolved.amount === 'number' && Number.isFinite(resolved.amount)
        ? Math.max(0, Math.min(2000, Math.floor(resolved.amount)))
        : amount;
    const txLabel = (resolved.label || label).trim().slice(0, 80) || 'Reward';
    awardedAmount = txAmount;
    finalLabel = txLabel;

    const rawCoins = Number(uData.coins);
    const currentCoins = expired
      ? 0
      : Number.isFinite(rawCoins) && rawCoins >= 0
      ? rawCoins
      : 0;
    const currentRewards = Math.max(0, Math.floor(Number(uData.rewardsEarned) || 0));
    nextTotalRewards = currentRewards + txAmount;
    playerIgn = (uData.ign || uData.name || 'Player').trim().slice(0, 60) || 'Player';
    playerMatches = Math.max(0, Math.floor(Number(uData.matchesPlayed) || 0));
    playerKills = Math.max(0, Math.floor(Number(uData.totalKills) || 0));

    tx.set(logRef, {
      userId: activeUid,
      type,
      amount: txAmount,
      label: txLabel,
      dayKey,
      createdAt: serverTimestamp(),
    });

    const clampMs = (v: unknown) => {
      const n = Math.floor(Number(v) || 0);
      return Number.isFinite(n) && n >= 0 ? Math.min(9999999999999, n) : 0;
    };

    const userUpdatePayload: Record<string, unknown> = {
      coins: currentCoins + txAmount,
      rewardsEarned: nextTotalRewards,
      totalCoinsEarned: Math.max(0, Math.floor(Number(uData.totalCoinsEarned) || 0)) + txAmount,
      lastRewardLogId: chosenLogId,
      ...extraUpdates,
      updatedAt: serverTimestamp(),
    };
    if (expired) {
      userUpdatePayload.winningCoins = 0;
      if (!('watchCoins' in extraUpdates)) {
        userUpdatePayload.watchCoins = 0;
      }
      userUpdatePayload.coinClaimedAtMs = 0;
      userUpdatePayload.coinExpiresAtMs = 0;
    } else if (txAmount > 0) {
      userUpdatePayload.coinClaimedAtMs = nowMs;
      userUpdatePayload.coinExpiresAtMs = nowMs + COIN_EXPIRATION_MS;
    } else {
      userUpdatePayload.coinClaimedAtMs = clampMs(uData.coinClaimedAtMs);
      userUpdatePayload.coinExpiresAtMs = clampMs(uData.coinExpiresAtMs);
    }

    tx.update(userRef, userUpdatePayload);
  });

  return {
    nextTotalRewards,
    playerIgn,
    playerMatches,
    playerKills,
    logId: finalLogId,
    awardedAmount,
    finalLabel,
  };
}

async function executeDailyRewardClaim(params: {
  uid: string;
  logId: string;
  type: RewardLogType;
  amount: number;
  label: string;
  dayKey: string;
  dailyLimit?: number;
  buildUserUpdates: (current: UserProfile) => Record<string, unknown>;
  resolveClaim?: (current: UserProfile) => {
    amount?: number;
    label?: string;
    updates: Record<string, unknown>;
  };
}): Promise<number> {
  const activeUid = auth.currentUser?.uid || params.uid;
  const resolvedParams = { ...params, uid: activeUid };
  let path = `users/${activeUid}/rewardLogs/${resolvedParams.logId}`;
  try {
    await auth.currentUser?.getIdToken().catch(() => {});
    await expireUserCoinsIfDue(activeUid);

    let result: {
      nextTotalRewards: number;
      playerIgn: string;
      playerMatches: number;
      playerKills: number;
      logId: string;
      awardedAmount: number;
      finalLabel: string;
    };

    try {
      result = await runRewardClaimTransaction(resolvedParams);
    } catch (firstErr) {
      const msg = firstErr instanceof Error ? firstErr.message : String(firstErr);
      if (msg.toLowerCase().includes('permission')) {
        await auth.currentUser?.getIdToken(true).catch(() => {});
        await repairUserProfileIfNeeded(activeUid).catch(() => false);
        result = await runRewardClaimTransaction(resolvedParams);
      } else {
        throw firstErr;
      }
    }

    path = `users/${activeUid}/rewardLogs/${result.logId}`;
    const { nextTotalRewards, playerIgn, playerMatches, playerKills, awardedAmount, finalLabel } =
      result;

    // Non-blocking leaderboard sync so reward claims never abort on secondary leaderboard doc
    void (async () => {
      try {
        const lbRef = doc(db, 'leaderboard', activeUid);
        const lbSnap = await getDoc(lbRef);
        if (lbSnap.exists()) {
          const curLbRewards = Number(lbSnap.data().rewardsEarned) || 0;
          await updateDoc(lbRef, {
            rewardsEarned: curLbRewards + awardedAmount,
            updatedAt: serverTimestamp(),
          });
        } else {
          await setDoc(lbRef, {
            uid: activeUid,
            ign: playerIgn,
            matchesPlayed: 0,
            totalKills: 0,
            rewardsEarned: 0,
            updatedAt: serverTimestamp(),
          });
          if (awardedAmount > 0 || playerMatches > 0 || playerKills > 0) {
            await updateDoc(lbRef, {
              rewardsEarned: Math.min(2000, nextTotalRewards),
              updatedAt: serverTimestamp(),
            }).catch(() => {});
          }
        }
      } catch {
        // Ignore non-fatal leaderboard sync failure
      }
    })();

    void recordUserActivity({
      userId: activeUid,
      username: playerIgn,
      email: auth.currentUser?.email || `${activeUid}@player.agbattle`,
      eventType: 'coins_received',
      title: finalLabel,
      details: `+${awardedAmount} AG coins credited (${resolvedParams.type})`,
    });

    return awardedAmount;
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('Already claimed') ||
        error.message.includes('No free spins') ||
        error.message.includes('Daily limit') ||
        error.message.includes('Daily spin log') ||
        error.message.includes('Player profile not found') ||
        error.message.includes('account is banned'))
    ) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function claimDailyLoginReward(
  uid: string,
  currentStreak: number,
  baseRewardCoins = 5
): Promise<number> {
  const dayKey = getTodayKey();
  const yesterdayKey = getYesterdayKey();
  const schedule = getEscalatingStreakSchedule(baseRewardCoins);
  const previewState = computeDailyStreakState(undefined, currentStreak, dayKey, yesterdayKey);
  const fallbackAmount = Math.min(500, schedule[previewState.nextDay - 1] ?? 0);

  return executeDailyRewardClaim({
    uid,
    logId: `daily_login_${dayKey}`,
    type: 'daily_login',
    amount: fallbackAmount,
    label: `Daily Login Streak (Day ${previewState.nextDay})`,
    dayKey,
    buildUserUpdates: () => ({
      dailyStreak: previewState.nextDay,
      lastDailyLoginDate: dayKey,
    }),
    resolveClaim: (uData) => {
      if (uData.lastDailyLoginDate === dayKey) {
        throw new Error('Already claimed today.');
      }
      const state = computeDailyStreakState(
        uData.lastDailyLoginDate,
        uData.dailyStreak,
        dayKey,
        yesterdayKey
      );
      const nextDay = Math.min(7, Math.max(1, state.nextDay));
      const rewardAmount = Math.min(500, schedule[nextDay - 1] ?? 0);
      return {
        amount: rewardAmount,
        label: `Daily Check-in Streak (Day ${nextDay}/7)`,
        updates: {
          dailyStreak: nextDay,
          lastDailyLoginDate: dayKey,
        },
      };
    },
  });
}

export async function claimDailyCheckInReward(uid: string, rewardCoins = 5): Promise<number> {
  const dayKey = getTodayKey();
  const amount = Math.max(0, Math.min(500, Math.floor(Number(rewardCoins) || 0)));
  return executeDailyRewardClaim({
    uid,
    logId: `daily_checkin_${dayKey}`,
    type: 'daily_checkin',
    amount,
    label: 'Daily Check-in Task',
    dayKey,
    buildUserUpdates: () => ({
      lastCheckInDate: dayKey,
    }),
  });
}

export async function claimWatchAdReward(
  uid: string,
  currentAdsToday: number,
  rewardCoins = 10,
  dailyLimit = 6,
  adFormat: 'watch_ad' | 'rewarded_interstitial' = 'watch_ad'
): Promise<number> {
  const dayKey = getTodayKey();
  const safeLimit = Math.max(1, Math.min(50, Math.floor(Number(dailyLimit) || 6)));
  const slot = currentAdsToday + 1;
  if (slot > safeLimit) {
    throw new Error(`Daily limit of ${safeLimit} ads reached. Come back tomorrow!`);
  }
  const amount = Math.max(0, Math.min(500, Math.floor(Number(rewardCoins) || 0)));
  const prefix = adFormat === 'rewarded_interstitial' ? 'rewarded_interstitial' : 'watch_ad';
  return executeDailyRewardClaim({
    uid,
    logId: `${prefix}_${dayKey}_${slot}`,
    type: adFormat,
    amount,
    label:
      adFormat === 'rewarded_interstitial'
        ? `Rewarded Interstitial #${slot}`
        : `Watched Ad #${slot}`,
    dayKey,
    dailyLimit: safeLimit,
    buildUserUpdates: (uData) => {
      const liveAds =
        uData.lastAdDate === dayKey ? Math.max(0, Math.floor(Number(uData.adsWatchedToday) || 0)) : 0;
      const nextSlot = Math.min(safeLimit, Math.max(1, liveAds + 1));
      return {
        adsWatchedToday: nextSlot,
        lastAdDate: dayKey,
        watchCoins: Math.max(0, Number(uData.watchCoins) || 0) + amount,
        watchCoinsExpiresMs: 0,
      };
    },
  });
}

export interface PendingAdMobRewardClaim {
  nonce: string;
  format: 'watch_ad' | 'rewarded_interstitial';
  amount: number;
  dailyLimit: number;
  verifiedAtMs: number;
}

const PENDING_ADMOB_REWARDS_KEY_PREFIX = 'ag_pending_admob_rewards_v1_';

export function readPendingAdMobRewards(uid: string): PendingAdMobRewardClaim[] {
  if (!uid || typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(`${PENDING_ADMOB_REWARDS_KEY_PREFIX}${uid}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const now = Date.now();
    return parsed
      .filter(
        (item): item is PendingAdMobRewardClaim =>
          Boolean(
            item &&
              typeof item.nonce === 'string' &&
              item.nonce.length > 0 &&
              (item.format === 'watch_ad' || item.format === 'rewarded_interstitial') &&
              typeof item.amount === 'number' &&
              typeof item.verifiedAtMs === 'number' &&
              now - item.verifiedAtMs < 24 * 60 * 60 * 1000
          )
      )
      .slice(0, 10);
  } catch {
    return [];
  }
}

export function enqueuePendingAdMobReward(uid: string, claim: PendingAdMobRewardClaim): void {
  if (!uid || typeof localStorage === 'undefined') return;
  try {
    const existing = readPendingAdMobRewards(uid).filter((c) => c.nonce !== claim.nonce);
    const next = [...existing, claim].slice(-10);
    localStorage.setItem(`${PENDING_ADMOB_REWARDS_KEY_PREFIX}${uid}`, JSON.stringify(next));
  } catch {
    // Non-fatal if storage unavailable
  }
}

export function clearPendingAdMobReward(uid: string, nonce: string): void {
  if (!uid || !nonce || typeof localStorage === 'undefined') return;
  try {
    const remaining = readPendingAdMobRewards(uid).filter((c) => c.nonce !== nonce);
    if (remaining.length === 0) {
      localStorage.removeItem(`${PENDING_ADMOB_REWARDS_KEY_PREFIX}${uid}`);
    } else {
      localStorage.setItem(`${PENDING_ADMOB_REWARDS_KEY_PREFIX}${uid}`, JSON.stringify(remaining));
    }
  } catch {
    // Non-fatal
  }
}

export async function reconcilePendingAdMobRewards(
  uid: string,
  currentAdsToday: number,
  dailyLimit: number
): Promise<number> {
  const queue = readPendingAdMobRewards(uid);
  if (queue.length === 0) return 0;
  let totalCredited = 0;
  let slotCursor = Math.max(0, Math.floor(currentAdsToday || 0));

  for (const item of queue) {
    try {
      const limit = Math.max(1, Math.min(50, Math.floor(item.dailyLimit || dailyLimit || 6)));
      const credited = await claimWatchAdReward(
        uid,
        slotCursor,
        item.amount,
        limit,
        item.format
      );
      totalCredited += credited;
      slotCursor += 1;
      clearPendingAdMobReward(uid, item.nonce);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.includes('Daily limit') || msg.includes('Already claimed') || msg.includes('banned')) {
        clearPendingAdMobReward(uid, item.nonce);
      }
      break;
    }
  }
  return totalCredited;
}

export async function claimWatchAdsBonusTask(
  uid: string,
  adsToday: number,
  bonusCoins = 30,
  requiredAds = 6
): Promise<number> {
  const safeReq = Math.max(1, Math.min(50, Math.floor(Number(requiredAds) || 6)));
  const amount = Math.max(0, Math.min(1000, Math.floor(Number(bonusCoins) || 0)));
  if (adsToday < safeReq) {
    throw new Error(`Watch ${safeReq - adsToday} more ads to unlock this +${amount} bonus.`);
  }
  const dayKey = getTodayKey();
  return executeDailyRewardClaim({
    uid,
    logId: `watch_ad_bonus_${dayKey}`,
    type: 'watch_ad_bonus',
    amount,
    label: `Watch ${safeReq} Video Ads Task Bonus`,
    dayKey,
    buildUserUpdates: () => ({
      adsBonusClaimDate: dayKey,
    }),
  });
}

export async function claimJoinMatchTask(uid: string, rewardCoins = 10): Promise<number> {
  const dayKey = getTodayKey();
  const amount = Math.max(0, Math.min(500, Math.floor(Number(rewardCoins) || 0)));
  return executeDailyRewardClaim({
    uid,
    logId: `join_task_${dayKey}`,
    type: 'join_task',
    amount,
    label: 'Join a Match Daily Bonus',
    dayKey,
    buildUserUpdates: () => ({
      joinTaskClaimDate: dayKey,
    }),
  });
}

export async function claimPlayGameTask(uid: string, rewardCoins = 15): Promise<number> {
  const dayKey = getTodayKey();
  const amount = Math.max(0, Math.min(500, Math.floor(Number(rewardCoins) || 0)));
  return executeDailyRewardClaim({
    uid,
    logId: `play_task_${dayKey}`,
    type: 'play_task',
    amount,
    label: 'Play a Game Daily Bonus',
    dayKey,
    buildUserUpdates: () => ({
      playTaskClaimDate: dayKey,
    }),
  });
}

export type DailyMissionKind =
  | 'mission_profile'
  | 'mission_tournaments'
  | 'mission_announcements'
  | 'mission_referral';

const MISSION_FLAG_PREFIX = 'ag_daily_mission_done_v1_';

export function buildDailyMissionLogId(kind: DailyMissionKind, dayKey: string): string {
  return `${kind}_${dayKey}`;
}

export function markDailyMissionActivityDone(
  uid: string,
  activity: 'tournaments' | 'announcements',
  dayKey = getTodayKey()
): void {
  if (!uid || typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(`${MISSION_FLAG_PREFIX}${uid}_${activity}_${dayKey}`, '1');
  } catch {
    // Non-fatal if storage unavailable
  }
}

export function hasDailyMissionActivityDone(
  uid: string,
  activity: 'tournaments' | 'announcements',
  dayKey = getTodayKey()
): boolean {
  if (!uid || typeof localStorage === 'undefined') return false;
  try {
    return localStorage.getItem(`${MISSION_FLAG_PREFIX}${uid}_${activity}_${dayKey}`) === '1';
  } catch {
    return false;
  }
}

export function isPlayerProfileMissionComplete(profile: Pick<UserProfile, 'ign' | 'ffuid' | 'mobile' | 'bio'>): boolean {
  const hasIgn = Boolean(profile.ign?.trim() && profile.ign.trim().length >= 2);
  const hasFfuid = Boolean(profile.ffuid?.trim() && profile.ffuid.trim().length >= 5);
  const hasExtra = Boolean((profile.mobile?.trim() && profile.mobile.trim().length >= 8) || (profile.bio?.trim() && profile.bio.trim().length >= 5));
  return hasIgn && hasFfuid && hasExtra;
}

export async function claimDailyMissionReward(params: {
  uid: string;
  kind: DailyMissionKind;
  rewardCoins: number;
  label: string;
}): Promise<number> {
  const dayKey = getTodayKey();
  const amount = Math.max(0, Math.min(500, Math.floor(Number(params.rewardCoins) || 0)));
  return executeDailyRewardClaim({
    uid: params.uid,
    logId: buildDailyMissionLogId(params.kind, dayKey),
    type: params.kind,
    amount,
    label: params.label.trim().slice(0, 80) || 'Daily Mission Bonus',
    dayKey,
    buildUserUpdates: () => ({}),
  });
}

export interface SpinOutcome {
  sliceIndex: number;
  label: string;
  baseCoins: number;
  awardedCoins: number;
  activatedDouble: boolean;
}

export interface SpinSliceConfig {
  label: string;
  coins: number;
  isDouble?: boolean;
  color: string;
}

export const SPIN_SLICES: SpinSliceConfig[] = [
  { label: '100', coins: 100, color: '#f5b727' },
  { label: '50', coins: 50, color: '#1b2768' },
  { label: '2x', coins: 0, isDouble: true, color: '#6b38fb' },
  { label: '30', coins: 30, color: '#1b2768' },
  { label: '5', coins: 5, color: '#6b38fb' },
  { label: '20', coins: 20, color: '#1b2768' },
  { label: 'X', coins: 0, color: '#6b38fb' },
  { label: '10', coins: 10, color: '#1b2768' },
];

export function parseSpinSlices(csv?: string): SpinSliceConfig[] {
  const rawTokens = (csv || '')
    .split(/[,;]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  if (rawTokens.length !== 8) {
    return SPIN_SLICES;
  }

  const colors = ['#f5b727', '#1b2768', '#6b38fb', '#1b2768', '#6b38fb', '#1b2768', '#6b38fb', '#1b2768'];
  const parsed: SpinSliceConfig[] = [];

  for (let i = 0; i < 8; i += 1) {
    const token = rawTokens[i];
    const upper = token.toUpperCase();
    if (upper === '2X') {
      parsed.push({ label: '2x', coins: 0, isDouble: true, color: colors[i] });
    } else if (upper === 'X' || upper === '0') {
      parsed.push({ label: 'X', coins: 0, color: colors[i] });
    } else {
      const val = Math.floor(Number(token));
      if (!Number.isFinite(val) || val < 0 || val > 1000) {
        return SPIN_SLICES;
      }
      parsed.push({
        label: val === 0 ? 'X' : String(val),
        coins: val,
        color: colors[i],
      });
    }
  }

  return parsed;
}

export async function performSpinAndWin(
  user: UserProfile,
  spinsUsedToday: number,
  spinsDailyLimit = 3,
  spinSlicesCsv?: string
): Promise<SpinOutcome> {
  const dayKey = getTodayKey();
  const safeLimit = Math.max(1, Math.min(50, Math.floor(Number(spinsDailyLimit) || 3)));
  const nextSpinNumber = spinsUsedToday + 1;
  if (nextSpinNumber > safeLimit) {
    throw new Error('No free spins left today. Come back tomorrow!');
  }

  const slices = parseSpinSlices(spinSlicesCsv);
  const weights = slices.map((s) => {
    if (s.isDouble) return 8;
    if (s.coins === 0) return 15;
    if (s.coins >= 100) return 2;
    if (s.coins >= 50) return 5;
    if (s.coins >= 30) return 12;
    if (s.coins >= 20) return 16;
    if (s.coins >= 10) return 18;
    return 24;
  });
  const totalW = weights.reduce((a, b) => a + b, 0);
  let r = Math.random() * totalW;
  let sliceIndex = weights.length - 1;
  for (let i = 0; i < weights.length; i += 1) {
    r -= weights[i];
    if (r <= 0) {
      sliceIndex = i;
      break;
    }
  }

  const chosen = slices[sliceIndex];
  const doubleActive = Boolean(user.spinDoubleActive);
  const awardedCoins = chosen.isDouble
    ? 0
    : Math.min(2000, chosen.coins * (doubleActive ? 2 : 1));
  const nextDouble = chosen.isDouble ? true : false;

  let logSuffix = nextSpinNumber;
  if (user.lastRewardLogId === `spin_${dayKey}_${logSuffix}`) {
    logSuffix = Math.min(999, Math.max(nextSpinNumber + 1, (Date.now() % 899) + 100));
  }

  await executeDailyRewardClaim({
    uid: user.uid,
    logId: `spin_${dayKey}_${logSuffix}`,
    type: 'spin_win',
    amount: awardedCoins,
    label: chosen.isDouble
      ? 'Spin & Win · 2x Next Reward'
      : awardedCoins > 0
      ? `Spin & Win · +${awardedCoins} Coins`
      : 'Spin & Win · Better luck next time',
    dayKey,
    dailyLimit: safeLimit,
    buildUserUpdates: (uData) => {
      const liveSpins =
        uData.lastSpinDate === dayKey
          ? Math.max(0, Math.floor(Number(uData.spinsUsedToday) || 0))
          : 0;
      const liveNextSpin = Math.min(safeLimit, Math.max(1, liveSpins + 1));
      return {
        spinsUsedToday: liveNextSpin,
        lastSpinDate: dayKey,
        spinDoubleActive: nextDouble,
      };
    },
  });

  return {
    sliceIndex,
    label: chosen.label,
    baseCoins: chosen.coins,
    awardedCoins,
    activatedDouble: Boolean(chosen.isDouble),
  };
}

/* ==================== TOURNAMENTS & PAYMENTS ==================== */

export interface SlotTeamPosition {
  team: number;
  position: string;
  label: string;
}

const POSITION_LETTERS = ['A', 'B', 'C', 'D'] as const;

export function getSlotTeamPosition(
  slotNumber: number,
  matchType?: string
): SlotTeamPosition {
  const safeSlot = Math.max(1, Math.floor(Number(slotNumber) || 1));
  const normType = (matchType || 'Solo').toLowerCase();
  const teamSize = normType === 'squad' ? 4 : normType === 'duo' ? 2 : 1;
  const team = Math.ceil(safeSlot / teamSize);
  const posIndex = (safeSlot - 1) % teamSize;
  const position = POSITION_LETTERS[posIndex] || 'A';
  return {
    team,
    position,
    label: `Team ${team} · Pos ${position}`,
  };
}

export function parseTournamentStartMs(timeStr?: string): number | null {
  const raw = (timeStr || '').trim();
  if (!raw) return null;

  // Direct native parse for ISO / standard date-time strings
  const direct = Date.parse(raw);
  if (Number.isFinite(direct) && direct > 1_600_000_000_000) {
    return direct;
  }

  const now = new Date();
  // Match DD/MM/YYYY or DD-MM-YYYY with optional HH:mm [AM/PM]
  const dmy = raw.match(
    /^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})(?:\s+|,\s*|\s*@\s*)?(?:(\d{1,2}):(\d{2})(?:\s*(AM|PM))?)?$/i
  );
  if (dmy) {
    const day = Number(dmy[1]);
    const month = Number(dmy[2]) - 1;
    const yearRaw = Number(dmy[3]);
    const year = yearRaw < 100 ? 2000 + yearRaw : yearRaw;
    let hours = dmy[4] ? Number(dmy[4]) : 0;
    const mins = dmy[5] ? Number(dmy[5]) : 0;
    const ampm = dmy[6]?.toUpperCase();
    if (ampm === 'PM' && hours < 12) hours += 12;
    if (ampm === 'AM' && hours === 12) hours = 0;
    const candidate = new Date(year, month, day, hours, mins, 0, 0).getTime();
    if (Number.isFinite(candidate)) return candidate;
  }

  // Match "Today 8:00 PM" / "Tomorrow 18:30" / "8:00 PM"
  const rel = raw.match(/^(today|tomorrow)?[\s,@]*(\d{1,2}):(\d{2})(?:\s*(AM|PM))?/i);
  if (rel) {
    const keyword = rel[1]?.toLowerCase();
    let hours = Number(rel[2]);
    const mins = Number(rel[3]);
    const ampm = rel[4]?.toUpperCase();
    if (ampm === 'PM' && hours < 12) hours += 12;
    if (ampm === 'AM' && hours === 12) hours = 0;
    const dt = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hours, mins, 0, 0);
    if (keyword === 'tomorrow') {
      dt.setDate(dt.getDate() + 1);
    } else if (!keyword && dt.getTime() < now.getTime()) {
      dt.setDate(dt.getDate() + 1);
    }
    if (Number.isFinite(dt.getTime())) return dt.getTime();
  }

  return null;
}

export async function joinTournamentSlot(
  user: UserProfile,
  tournament: Tournament,
  slotNumber: number,
  overrideIgn?: string
): Promise<void> {
  const activeUid = auth.currentUser?.uid || user.uid;
  const safeSlotNum = Math.floor(Number(slotNumber));
  const path = `tournaments/${tournament.id}/slots/${safeSlotNum}`;
  const cleanedOverride = (overrideIgn || '').trim().slice(0, 60);
  if (!Number.isFinite(safeSlotNum) || safeSlotNum < 1 || safeSlotNum > 100) {
    throw new Error('Select a valid slot number.');
  }
  try {
    await expireUserCoinsIfDue(activeUid);
    await runWithUserRepair(activeUid, () =>
      runTransaction(db, async (tx) => {
        const userRef = doc(db, 'users', activeUid);
        const trnRef = doc(db, 'tournaments', tournament.id);
        const slotRef = doc(db, 'tournaments', tournament.id, 'slots', String(safeSlotNum));
        const regRef = doc(db, 'tournaments', tournament.id, 'registrations', activeUid);

        const [userSnap, trnSnap, slotSnap, regSnap] = await Promise.all([
          tx.get(userRef),
          tx.get(trnRef),
          tx.get(slotRef),
          tx.get(regRef),
        ]);

        if (!userSnap.exists()) throw new Error('Player profile not found.');
        if (!trnSnap.exists()) throw new Error('Tournament not found.');
        const uData = userSnap.data() as UserProfile;
        const tData = trnSnap.data() as Tournament;
        const cleanFfuid = String(uData.ffuid || '').trim();
        const safeFee = Math.max(0, Math.min(100000, Number(tData.fee) || 0));
        const safeSlots = Math.max(2, Math.min(100, Math.floor(Number(tData.slots) || 0)));
        const safeFilled = Math.max(0, Math.floor(Number(tData.filledSlots) || 0));

        if (uData.banned) throw new Error('Your account is banned.');
        if (uData.accountStatus === 'restricted') throw new Error('Your account is temporarily restricted from joining tournaments.');
        if (!/^\d{6,14}$/.test(cleanFfuid)) throw new Error('Add a valid Free Fire UID in Profile first.');
        if (tData.status !== 'open') throw new Error('Tournament registration is closed.');
        if (regSnap.exists()) throw new Error('You are already registered in this match.');
        if (slotSnap.exists()) throw new Error('Slot just taken. Pick another slot.');
        if (safeSlotNum > safeSlots) throw new Error('Selected slot exceeds available match slots.');
        if (safeFilled >= safeSlots) throw new Error('Match is full.');
        if (isUserCoinBalanceExpired(uData)) {
          throw new Error('Not enough coins. Your AG Coins expired after 24 hours.');
        }

        const curCoins = Math.max(0, Number(uData.coins) || 0);
        if (curCoins < safeFee) throw new Error('Not enough coins. Add coins in Wallet.');

        const finalIgn = (cleanedOverride || uData.ign || uData.name || 'Player').trim().slice(0, 60);
        if (!finalIgn) throw new Error('Enter a valid in-game name.');

        const curWinning = Math.min(curCoins, Math.max(0, Number(uData.winningCoins) || 0));
        const nextCoins = Math.max(0, Math.min(10000000, curCoins - safeFee));
        const nextWinning = Math.min(curWinning, nextCoins);
        const nextMatches = Math.max(0, Math.min(100000, Math.floor(Number(uData.matchesPlayed) || 0) + 1));
        const nextSpent = Math.max(0, (Number(uData.totalCoinsSpent) || 0) + safeFee);

        const userUpdates: Record<string, unknown> = {
          coins: nextCoins,
          winningCoins: nextWinning,
          matchesPlayed: nextMatches,
          totalCoinsSpent: nextSpent,
          updatedAt: serverTimestamp(),
        };
        if (nextCoins === 0) {
          userUpdates.coinClaimedAtMs = 0;
          userUpdates.coinExpiresAtMs = 0;
        }

        tx.update(userRef, userUpdates);
        tx.update(trnRef, {
          filledSlots: Math.min(safeSlots, safeFilled + 1),
          updatedAt: serverTimestamp(),
        });
        tx.set(regRef, {
          userId: activeUid,
          tournamentId: tournament.id,
          slot: safeSlotNum,
          createdAt: serverTimestamp(),
        });
        tx.set(slotRef, {
          slot: safeSlotNum,
          tournamentId: tournament.id,
          userId: activeUid,
          ign: finalIgn,
          ffuid: cleanFfuid,
          feePaid: safeFee,
          createdAt: serverTimestamp(),
        });
      })
    );

    // Non-blocking leaderboard sync
    void (async () => {
      try {
        const lbRef = doc(db, 'leaderboard', activeUid);
        const lbSnap = await getDoc(lbRef);
        if (lbSnap.exists()) {
          const curLbMatches = Number(lbSnap.data().matchesPlayed) || 0;
          await updateDoc(lbRef, {
            matchesPlayed: curLbMatches + 1,
            updatedAt: serverTimestamp(),
          });
        }
      } catch {
        // Ignore optional leaderboard sync errors
      }
    })();
    void recordUserActivity({
      userId: activeUid,
      username: user.ign || user.name || 'Player',
      email: user.email,
      eventType: 'tournament_joined',
      title: `Joined ${tournament.title}`,
      details: `Booked Slot #${safeSlotNum} · Entry fee ${tournament.fee} AG coins`,
    });
    void upsertUserInboxNotification(activeUid, {
      notificationId: `reg_${tournament.id}_${activeUid}`,
      title: 'Registration Confirmed',
      message: `Slot #${safeSlotNum} booked in ${tournament.title} (${tournament.mode}). Open My Contests before match time for room credentials.`,
      category: 'tournament',
      priority: 'normal',
      actionLabel: 'View Contests',
      actionUrl: '/?dest=contests',
      tournamentId: tournament.id,
      source: 'smart',
    });
  } catch (error) {
    if (
      error instanceof Error &&
      !error.message.includes('Missing or insufficient permissions') &&
      (error.message.includes('Slot just taken') ||
        error.message.includes('Not enough coins') ||
        error.message.includes('already registered') ||
        error.message.includes('registration is closed') ||
        error.message.includes('Free Fire UID') ||
        error.message.includes('Match is full') ||
        error.message.includes('valid slot') ||
        error.message.includes('banned'))
    ) {
      throw error;
    }
    if (isPermissionDeniedError(error)) {
      try {
        const [uDiagSnap, tDiagSnap] = await Promise.all([
          getDoc(doc(db, 'users', activeUid)),
          getDoc(doc(db, 'tournaments', tournament.id)),
        ]);
        const issues: string[] = [];
        if (tDiagSnap.exists()) {
          const td = tDiagSnap.data() as Record<string, unknown>;
          const allowedTKeys = new Set([
            'title', 'mode', 'map', 'fee', 'prize', 'slots', 'filledSlots', 'time', 'banner',
            'card_image_url', 'match_banner_url', 'status',
            'perKill', 'matchType', 'version', 'rules', 'shortId',
            'winnerUid', 'winnerIgn', 'createdAt', 'updatedAt',
          ]);
          const extraKeys = Object.keys(td).filter((k) => !allowedTKeys.has(k));
          if (extraKeys.length) issues.push(`tournament extra fields: ${extraKeys.join(', ')}`);
          if (td.status !== 'open') issues.push(`tournament status is "${String(td.status)}"`);
          if (typeof td.slots !== 'number' || td.slots < 2 || td.slots > 100) issues.push('invalid tournament slots count');
          if (typeof td.banner === 'string' && td.banner.length > 500000) issues.push('tournament banner exceeds size limit');
          if (typeof td.rules === 'string' && td.rules.length > 1000) issues.push('tournament rules exceed 1000 chars');
        }
        if (uDiagSnap.exists()) {
          const ud = uDiagSnap.data() as Record<string, unknown>;
          if (typeof ud.photoUrl === 'string' && ud.photoUrl.length > 300000) issues.push('profile photo exceeds size limit');
          if (typeof ud.bio === 'string' && ud.bio.length > 160) issues.push('profile bio exceeds 160 chars');
          if (typeof ud.refCode !== 'string' || !/^[A-Z0-9]{4,16}$/.test(ud.refCode)) issues.push('invalid profile refCode');
        }
        if (issues.length > 0) {
          throw new Error(`Could not join match due to data validation (${issues.join('; ')}).`);
        }
      } catch (diagErr) {
        if (diagErr instanceof Error && diagErr.message.startsWith('Could not join match due to data validation')) {
          throw diagErr;
        }
      }
    }
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function fetchTournamentCredentials(
  tournamentId: string
): Promise<TournamentCredentials | null> {
  const path = `tournaments/${tournamentId}/private/credentials`;
  try {
    const snap = await getDoc(doc(db, 'tournaments', tournamentId, 'private', 'credentials'));
    return snap.exists() ? (snap.data() as TournamentCredentials) : null;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function submitUtrPayment(
  user: UserProfile,
  amount: number,
  utr: string,
  screenshotUrl: string
): Promise<void> {
  const cleanUtr = utr.trim();
  const cleanShot = (screenshotUrl || '').trim();
  if (!cleanShot || cleanShot.length < 20) {
    throw new Error('Please upload your UPI payment screenshot.');
  }
  if (cleanShot.length > 450000) {
    throw new Error('Payment screenshot is too large. Please upload a smaller image.');
  }
  const path = 'payments';
  try {
    const existingQ = query(
      collection(db, 'payments'),
      where('userId', '==', user.uid),
      where('utr', '==', cleanUtr)
    );
    const existingSnap = await getDocs(existingQ);
    if (!existingSnap.empty) {
      throw new Error('This UTR was already submitted.');
    }

    const payRef = doc(collection(db, 'payments'));
    await setDoc(payRef, {
      userId: user.uid,
      userIgn: user.ign.slice(0, 60),
      userEmail: user.email.slice(0, 120),
      amount,
      utr: cleanUtr,
      screenshotUrl: cleanShot,
      status: 'pending',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    void recordUserActivity({
      userId: user.uid,
      username: user.ign || user.name || 'Player',
      email: user.email,
      eventType: 'wallet_deposit',
      title: 'Wallet Top-up Requested',
      details: `Submitted Rs. ${amount} UPI deposit (UTR: ${cleanUtr})`,
    });
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('UTR was already submitted') ||
        error.message.includes('payment screenshot'))
    ) {
      throw error;
    }
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

/* ==================== ADMIN OPERATIONS ==================== */

export async function createTournament(input: {
  title: string;
  mode: TournamentMode;
  map: string;
  time: string;
  fee: number;
  prize: number;
  perKill: number;
  matchType: TournamentMatchType;
  version: TournamentVersion;
  slots: number;
  banner: string;
  card_image_url?: string;
  match_banner_url?: string;
  rules?: string;
  status?: 'upcoming' | 'open';
}): Promise<void> {
  try {
    const ref = doc(collection(db, 'tournaments'));
    const shortId = `#${Math.floor(1000 + Math.random() * 9000)}`;
    const matchBanner = input.match_banner_url !== undefined ? input.match_banner_url : input.banner;
    await setDoc(ref, {
      title: input.title.trim().slice(0, 100),
      mode: input.mode,
      map: input.map.trim().slice(0, 60),
      time: input.time.trim().slice(0, 60),
      fee: input.fee,
      prize: input.prize,
      perKill: input.perKill,
      matchType: input.matchType,
      version: input.version,
      slots: Math.min(100, Math.max(2, input.slots)),
      filledSlots: 0,
      banner: matchBanner,
      ...(input.card_image_url !== undefined ? { card_image_url: input.card_image_url } : {}),
      ...(matchBanner !== undefined ? { match_banner_url: matchBanner } : {}),
      rules: (input.rules || '').trim().slice(0, 1000),
      shortId,
      status: input.status === 'upcoming' ? 'upcoming' : 'open',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, 'tournaments');
  }
}

export async function updateTournamentDetails(
  tournamentId: string,
  updates: {
    title: string;
    mode: TournamentMode;
    map: string;
    time: string;
    fee: number;
    prize: number;
    perKill?: number;
    matchType?: TournamentMatchType;
    version?: TournamentVersion;
    slots: number;
    status: TournamentStatus;
    banner: string;
    card_image_url?: string;
    match_banner_url?: string;
  }
): Promise<void> {
  const path = `tournaments/${tournamentId}`;
  try {
    const matchBanner =
      updates.match_banner_url !== undefined ? updates.match_banner_url : updates.banner;
    const payload: Record<string, unknown> = {
      title: updates.title.trim().slice(0, 100),
      mode: updates.mode,
      map: updates.map.trim().slice(0, 60),
      time: updates.time.trim().slice(0, 60),
      fee: updates.fee,
      prize: updates.prize,
      perKill: updates.perKill ?? 0,
      matchType: updates.matchType ?? 'Squad',
      version: updates.version ?? 'TPP',
      slots: Math.min(100, Math.max(2, updates.slots)),
      status: updates.status,
      banner: matchBanner,
      updatedAt: serverTimestamp(),
    };
    if (updates.card_image_url !== undefined) {
      payload.card_image_url = updates.card_image_url;
    }
    if (updates.match_banner_url !== undefined) {
      payload.match_banner_url = updates.match_banner_url;
    }
    await updateDoc(doc(db, 'tournaments', tournamentId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function publishTournamentRoom(
  tournamentId: string,
  room: string,
  rpass: string
): Promise<void> {
  const path = `tournaments/${tournamentId}/private/credentials`;
  try {
    await setDoc(doc(db, 'tournaments', tournamentId, 'private', 'credentials'), {
      room: room.trim().slice(0, 40),
      rpass: rpass.trim().slice(0, 40),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function removePlayerFromSlot(
  tournament: Tournament,
  slot: TournamentSlot
): Promise<void> {
  const path = `tournaments/${tournament.id}/slots/${slot.id}`;
  try {
    await runTransaction(db, async (tx) => {
      const trnRef = doc(db, 'tournaments', tournament.id);
      const userRef = doc(db, 'users', slot.userId);
      const slotRef = doc(db, 'tournaments', tournament.id, 'slots', slot.id);
      const regRef = doc(db, 'tournaments', tournament.id, 'registrations', slot.userId);

      const [trnSnap, userSnap] = await Promise.all([tx.get(trnRef), tx.get(userRef)]);
      if (trnSnap.exists()) {
        const curFilled = (trnSnap.data() as Tournament).filledSlots || 0;
        tx.update(trnRef, {
          filledSlots: Math.max(0, curFilled - 1),
          updatedAt: serverTimestamp(),
        });
      }
      if (userSnap.exists()) {
        const curCoins = (userSnap.data() as UserProfile).coins || 0;
        tx.update(userRef, {
          coins: curCoins + slot.feePaid,
          updatedAt: serverTimestamp(),
        });
      }
      tx.delete(slotRef);
      tx.delete(regRef);
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function deleteTournamentWithRefunds(
  tournament: Tournament
): Promise<void> {
  const path = `tournaments/${tournament.id}`;
  try {
    const slotsSnap = await getDocs(
      query(
        collection(db, 'tournaments', tournament.id, 'slots'),
        where('tournamentId', '==', tournament.id)
      )
    );
    const slots = slotsSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<TournamentSlot, 'id'>) }));

    for (const s of slots) {
      await runTransaction(db, async (tx) => {
        const uRef = doc(db, 'users', s.userId);
        const uSnap = await tx.get(uRef);
        if (uSnap.exists()) {
          const curCoins = (uSnap.data() as UserProfile).coins || 0;
          tx.update(uRef, {
            coins: curCoins + s.feePaid,
            updatedAt: serverTimestamp(),
          });
        }
        tx.delete(doc(db, 'tournaments', tournament.id, 'slots', s.id));
        tx.delete(doc(db, 'tournaments', tournament.id, 'registrations', s.userId));
      });
    }

    await deleteDoc(doc(db, 'tournaments', tournament.id, 'private', 'credentials')).catch(() => {});
    await deleteDoc(doc(db, 'tournaments', tournament.id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function payTournamentWinner(
  tournament: Tournament,
  winner: UserProfile,
  kills = 0
): Promise<void> {
  const path = `tournaments/${tournament.id}`;
  try {
    await runWithUserRepair(winner.uid, () =>
      runTransaction(db, async (tx) => {
        const trnRef = doc(db, 'tournaments', tournament.id);
        const userRef = doc(db, 'users', winner.uid);
        const lbRef = doc(db, 'leaderboard', winner.uid);
        const [trnSnap, userSnap] = await Promise.all([tx.get(trnRef), tx.get(userRef)]);
        if (!trnSnap.exists() || !userSnap.exists()) {
          throw new Error('Tournament or winner not found.');
        }
        const uData = userSnap.data() as UserProfile;
        const killBonus = kills * (tournament.perKill || 0);
        const totalPayout = tournament.prize + killBonus;
        const nextRewards = (uData.rewardsEarned || 0) + totalPayout;
        const nextKills = (uData.totalKills || 0) + Math.max(0, kills);
        const expired = isUserCoinBalanceExpired(uData);
        const baseCoins = expired ? 0 : Math.max(0, Number(uData.coins) || 0);
        const curWinning = expired ? 0 : Math.max(0, Number(uData.winningCoins) || 0);

        const userUpdate: Record<string, unknown> = {
          coins: baseCoins + totalPayout,
          winningCoins: curWinning + totalPayout,
          totalCoinsEarned: (Number(uData.totalCoinsEarned) || 0) + totalPayout,
          tournamentsWon: (Number(uData.tournamentsWon) || 0) + 1,
          totalKills: nextKills,
          rewardsEarned: nextRewards,
          updatedAt: serverTimestamp(),
        };
        if (expired) {
          userUpdate.coinClaimedAtMs = 0;
          userUpdate.coinExpiresAtMs = 0;
        }

        tx.update(userRef, userUpdate);
        tx.set(lbRef, {
          uid: winner.uid,
          ign: winner.ign,
          matchesPlayed: uData.matchesPlayed || 0,
          totalKills: nextKills,
          rewardsEarned: nextRewards,
          updatedAt: serverTimestamp(),
        });
        tx.update(trnRef, {
          status: 'done',
          winnerUid: winner.uid,
          winnerIgn: winner.ign,
          updatedAt: serverTimestamp(),
        });
        if (totalPayout > 0) {
          tx.set(doc(collection(db, 'coinTransactions')), {
            userId: winner.uid,
            username: (uData.username || uData.ign || winner.ign || 'Player').slice(0, 60),
            userEmail: (uData.email || winner.email || `${winner.uid}@player.agbattle`).slice(0, 120),
            type: 'tournament_win',
            prevBalance: baseCoins,
            delta: totalPayout,
            newBalance: baseCoins + totalPayout,
            prevWinningCoins: curWinning,
            newWinningCoins: curWinning + totalPayout,
            reason: `Tournament Win: ${tournament.title}${kills > 0 ? ` (${kills} kills)` : ''}`.slice(0, 300),
            adminId: (auth.currentUser?.uid || winner.uid).slice(0, 128),
            adminEmail: (auth.currentUser?.email || OWNER_EMAIL).slice(0, 120),
            createdAt: serverTimestamp(),
          });
        }
      })
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function processPaymentRequest(
  payment: PaymentRequest,
  approved: boolean,
  coinRate: number,
  adminEmail: string
): Promise<void> {
  const path = `payments/${payment.id}`;
  try {
    await runWithUserRepair(payment.userId, () =>
      runTransaction(db, async (tx) => {
        const payRef = doc(db, 'payments', payment.id);
        const userRef = doc(db, 'users', payment.userId);
        const [paySnap, userSnap] = await Promise.all([tx.get(payRef), tx.get(userRef)]);

        if (!paySnap.exists()) throw new Error('Payment not found.');
        const curPay = paySnap.data() as PaymentRequest;
        if (curPay.status !== 'pending') throw new Error('Payment already processed.');

        tx.update(payRef, {
          status: approved ? 'approved' : 'rejected',
          processedBy: adminEmail,
          updatedAt: serverTimestamp(),
        });

        if (approved && userSnap.exists()) {
          const uData = userSnap.data() as UserProfile;
          const expired = isUserCoinBalanceExpired(uData);
          const curCoins = expired ? 0 : Math.max(0, Number(uData.coins) || 0);
          const credit = Math.round(payment.amount * coinRate);
          const userUpdate: Record<string, unknown> = {
            coins: curCoins + credit,
            totalCoinsEarned: (Number(uData.totalCoinsEarned) || 0) + credit,
            updatedAt: serverTimestamp(),
          };
          if (expired) {
            userUpdate.winningCoins = 0;
            userUpdate.coinClaimedAtMs = 0;
            userUpdate.coinExpiresAtMs = 0;
          }
          tx.update(userRef, userUpdate);
          if (credit > 0) {
            const prevWin = expired ? 0 : Math.min(curCoins, Math.max(0, Number(uData.winningCoins) || 0));
            tx.set(doc(collection(db, 'coinTransactions')), {
              userId: uData.uid,
              username: (uData.username || uData.ign || payment.userIgn || 'Player').slice(0, 60),
              userEmail: (uData.email || payment.userEmail || `${uData.uid}@player.agbattle`).slice(0, 120),
              type: 'payment_topup',
              prevBalance: curCoins,
              delta: credit,
              newBalance: curCoins + credit,
              prevWinningCoins: prevWin,
              newWinningCoins: prevWin,
              reason: `UPI Deposit Approved · Rs. ${payment.amount} (UTR ${payment.utr})`.slice(0, 300),
              adminId: (auth.currentUser?.uid || uData.uid).slice(0, 128),
              adminEmail: (adminEmail || auth.currentUser?.email || OWNER_EMAIL).slice(0, 120),
              createdAt: serverTimestamp(),
            });
          }
        }
      })
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function adjustPlayerCoins(
  user: UserProfile,
  delta: number,
  asWinningCoins = false
): Promise<void> {
  const path = `users/${user.uid}`;
  try {
    const nextCoins = Math.max(0, (Number(user.coins) || 0) + delta);
    const curWinning = Math.max(0, Number(user.winningCoins) || 0);
    const nextWinning = asWinningCoins
      ? Math.min(nextCoins, Math.max(0, curWinning + delta))
      : Math.min(nextCoins, curWinning);

    await runWithUserRepair(user.uid, () =>
      updateDoc(doc(db, 'users', user.uid), {
        coins: nextCoins,
        winningCoins: nextWinning,
        updatedAt: serverTimestamp(),
      })
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function toggleBanPlayer(user: UserProfile): Promise<void> {
  const path = `users/${user.uid}`;
  try {
    await runWithUserRepair(user.uid, () =>
      updateDoc(doc(db, 'users', user.uid), {
        banned: !user.banned,
        updatedAt: serverTimestamp(),
      })
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function saveModeBanner(mode: TournamentMode, imageUrl: string): Promise<void> {
  await saveModeBannerImage(mode, 'card', imageUrl);
}

export async function saveModeBannerImage(
  mode: TournamentMode,
  slot: 'card' | 'match',
  url: string
): Promise<void> {
  const id = modeToBannerId(mode);
  const path = `modeBanners/${id}`;
  try {
    const payload: Record<string, unknown> = {
      mode,
      updatedAt: serverTimestamp(),
    };
    if (slot === 'card') {
      payload.card_image_url = url;
      payload.imageUrl = url;
    } else {
      payload.match_banner_url = url;
    }
    await setDoc(doc(db, 'modeBanners', id), payload, { merge: true });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function restoreModeBannerDefault(
  mode: TournamentMode,
  slot: 'card' | 'match'
): Promise<void> {
  const id = modeToBannerId(mode);
  const path = `modeBanners/${id}`;
  try {
    const payload: Record<string, unknown> = {
      mode,
      updatedAt: serverTimestamp(),
    };
    if (slot === 'card') {
      payload.card_image_url = '';
      payload.imageUrl = '';
    } else {
      payload.match_banner_url = '';
    }
    await setDoc(doc(db, 'modeBanners', id), payload, { merge: true });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function saveTournamentImage(
  tournamentId: string,
  slot: 'card' | 'match',
  url: string
): Promise<void> {
  const path = `tournaments/${tournamentId}`;
  try {
    const payload: Record<string, unknown> = {
      updatedAt: serverTimestamp(),
    };
    if (slot === 'card') {
      payload.card_image_url = url;
    } else {
      payload.match_banner_url = url;
      payload.banner = url;
    }
    await updateDoc(doc(db, 'tournaments', tournamentId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function removeModeBanner(mode: TournamentMode): Promise<void> {
  const id = modeToBannerId(mode);
  const path = `modeBanners/${id}`;
  try {
    await deleteDoc(doc(db, 'modeBanners', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

const ALLOWED_PUBLIC_SETTINGS_KEYS = new Set<string>([
  'appName', 'tagline', 'accentColor', 'coinRate', 'withdrawCoinRate', 'minTopup', 'refUser', 'refRef',
  'announcement', 'maintenance', 'registration', 'google', 'logoUrl',
  'upiLogoUrl', 'redeemLogoUrl', 'upiWithdrawTiers', 'redeemWithdrawTiers',
  'upiPayoutEnabled', 'redeemPayoutEnabled',
  'rulesText', 'supportEmail', 'whatsappNumber', 'websiteUrl', 'youtubeUrl', 'whatsappUrl', 'instagramUrl',
  'telegramHandle', 'telegramUrl', 'minWithdraw',
  'contactText', 'aboutText', 'faqText', 'privacyText', 'termsText',
  'promoTitle', 'promoSubtitle',
  'playAdsEnabled', 'customPlayAdTitle', 'customPlayAdSubtitle', 'customPlayAdUrl', 'customPlayAdLogoUrl',
  'earnEnabled', 'dailyTasksEnabled', 'spinEnabled', 'watchAdsEnabled',
  'leaderboardEnabled', 'referralEnabled', 'rulesCardEnabled', 'myContestsEnabled',
  'dailyLoginCoins', 'dailyCheckInCoins', 'watchAdCoins', 'watchAdsDailyLimit',
  'watchAdBonusCoins', 'joinTaskCoins', 'playTaskCoins', 'spinsDailyLimit',
  'missionProfileCoins', 'missionTourCoins', 'missionAnnCoins', 'missionReferralCoins',
  'spinSlicesCsv', 'adDurationSeconds', 'maintenanceMessage', 'promoBannerUrl',
  'homeSectionTitle', 'hiddenModesCsv', 'quickTopupPresets', 'withdrawNoticeText',
  'appVersion', 'latestVersionCode', 'minSupportedVersion', 'minSupportedVersionCode',
  'apkDownloadUrl', 'updateTitle', 'updateDescription', 'releaseNotes', 'releaseDate',
  'forceUpdate', 'updateAvailable', 'apkGithubRepo', 'apkFileSizeBytes',
  'updateNoticeText', 'adminIdleTimeoutMinutes',
  'whatsappBannerUrl', 'whatsappBannerEnabled', 'instagramBannerUrl', 'instagramBannerEnabled',
  'youtubeBannerUrl', 'youtubeBannerEnabled',
  'admobEnabled', 'admobTestMode', 'admobAppId',
  'admobBannerEnabled', 'admobInterstitialEnabled', 'admobRewardedEnabled',
  'admobRewardedInterstitialEnabled', 'admobNativeEnabled', 'admobAppPromoEnabled',
  'admobBannerUnitId', 'admobInterstitialUnitId', 'admobRewardedUnitId',
  'admobRewardedInterstitialUnitId', 'admobNativeUnitId', 'admobAppPromoUnitId',
  'admobInterstitialFrequency', 'admobBannerPositionsCsv',
  'admobRewardedCoins', 'admobRewardedInterstitialCoins',
  'admobAutoTimerEnabled', 'admobAutoTimerMinutes',
  'admobWatchJoinEnabled', 'admobWatchJoinFreeEnabled', 'admobWatchJoinPaidEnabled',
  'supportAvailabilityText', 'supportExpectedResponseText', 'supportAcceptingChat',
]);

export async function saveAppSettings(
  publicSettings: PublicSettings,
  paymentSettings: PaymentSettings
): Promise<void> {
  try {
    const cleanPublic = Object.fromEntries(
      Object.entries(publicSettings).filter(
        ([key, value]) => ALLOWED_PUBLIC_SETTINGS_KEYS.has(key) && value !== undefined
      )
    ) as Record<string, unknown>;

    const clampStr = (k: string, maxLen: number, fallback = '') => {
      const v = typeof cleanPublic[k] === 'string' ? (cleanPublic[k] as string) : fallback;
      cleanPublic[k] = v.slice(0, maxLen);
    };
    const clampNum = (k: string, min: number, max: number, fallback: number) => {
      const n = Number(cleanPublic[k]);
      cleanPublic[k] = Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
    };

    cleanPublic.appName = (typeof cleanPublic.appName === 'string' ? cleanPublic.appName.trim() : '')
      .slice(0, 60) || 'AG BATTLE';
    clampStr('tagline', 80, 'PLAY · EARN · WIN');
    clampStr('accentColor', 20, '#2f7bff');
    clampStr('announcement', 500);
    clampStr('logoUrl', 450000, DEFAULT_LOGO_URL);
    clampStr('upiLogoUrl', 250000);
    clampStr('redeemLogoUrl', 250000);
    clampStr('upiWithdrawTiers', 240);
    clampStr('redeemWithdrawTiers', 240);
    clampStr('rulesText', 5000);
    clampStr('supportEmail', 120);
    clampStr('whatsappNumber', 40);
    clampStr('websiteUrl', 300);
    clampStr('youtubeUrl', 300);
    clampStr('whatsappUrl', 300);
    clampStr('instagramUrl', 300);
    clampStr('telegramHandle', 80);
    clampStr('telegramUrl', 300);
    clampStr('contactText', 15000);
    clampStr('aboutText', 15000);
    clampStr('faqText', 15000);
    clampStr('privacyText', 15000);
    clampStr('termsText', 15000);
    clampStr('promoTitle', 100);
    clampStr('promoSubtitle', 120);
    clampStr('customPlayAdTitle', 80);
    clampStr('customPlayAdSubtitle', 140);
    clampStr('customPlayAdUrl', 300);
    clampStr('customPlayAdLogoUrl', 250000);
    clampStr('spinSlicesCsv', 120);
    clampStr('maintenanceMessage', 400);
    clampStr('promoBannerUrl', 400000);
    clampStr('homeSectionTitle', 60);
    clampStr('hiddenModesCsv', 300);
    clampStr('quickTopupPresets', 80);
    clampStr('withdrawNoticeText', 600);
    clampStr('appVersion', 32, '2.4.0');
    clampStr('minSupportedVersion', 32, '2.0.0');
    const rawApkUrl =
      typeof cleanPublic.apkDownloadUrl === 'string' ? cleanPublic.apkDownloadUrl.trim() : '';
    cleanPublic.apkDownloadUrl =
      rawApkUrl && isValidApkDownloadTarget(rawApkUrl) ? rawApkUrl.slice(0, 600) : '';
    clampStr('updateTitle', 100, 'NEW UPDATE AVAILABLE!');
    clampStr(
      'updateDescription',
      300,
      'Please update your AG BATTLE application to the latest version to continue enjoying the best gaming experience.'
    );
    clampStr('releaseNotes', 2000);
    clampStr('releaseDate', 40);
    clampStr('apkGithubRepo', 120);
    clampStr('updateNoticeText', 300);
    clampStr('whatsappBannerUrl', 500000);
    clampStr('instagramBannerUrl', 500000);
    clampStr('youtubeBannerUrl', 500000);
    clampStr('admobAppId', 80, DEFAULT_PUBLIC_SETTINGS.admobAppId || '');
    clampStr('admobBannerUnitId', 80, DEFAULT_PUBLIC_SETTINGS.admobBannerUnitId || '');
    clampStr('admobInterstitialUnitId', 80, DEFAULT_PUBLIC_SETTINGS.admobInterstitialUnitId || '');
    clampStr('admobRewardedUnitId', 80, DEFAULT_PUBLIC_SETTINGS.admobRewardedUnitId || '');
    clampStr(
      'admobRewardedInterstitialUnitId',
      80,
      DEFAULT_PUBLIC_SETTINGS.admobRewardedInterstitialUnitId || ''
    );
    clampStr('admobNativeUnitId', 80, DEFAULT_PUBLIC_SETTINGS.admobNativeUnitId || '');
    clampStr('admobAppPromoUnitId', 80, DEFAULT_PUBLIC_SETTINGS.admobAppPromoUnitId || '');
    clampStr(
      'admobBannerPositionsCsv',
      200,
      DEFAULT_PUBLIC_SETTINGS.admobBannerPositionsCsv || ''
    );
    clampStr('supportAvailabilityText', 140);
    clampStr('supportExpectedResponseText', 140);
    cleanPublic.supportAcceptingChat = cleanPublic.supportAcceptingChat !== false;

    const clampBool = (k: string, fallback: boolean) => {
      cleanPublic[k] = typeof cleanPublic[k] === 'boolean' ? cleanPublic[k] : fallback;
    };
    clampBool('maintenance', false);
    clampBool('registration', true);
    clampBool('google', true);
    clampBool('upiPayoutEnabled', true);
    clampBool('redeemPayoutEnabled', true);
    clampBool('playAdsEnabled', false);
    clampBool('earnEnabled', true);
    clampBool('dailyTasksEnabled', true);
    clampBool('spinEnabled', true);
    clampBool('watchAdsEnabled', true);
    clampBool('leaderboardEnabled', true);
    clampBool('referralEnabled', true);
    clampBool('rulesCardEnabled', true);
    clampBool('myContestsEnabled', true);
    clampBool('forceUpdate', false);
    clampBool('updateAvailable', true);
    clampBool('whatsappBannerEnabled', true);
    clampBool('instagramBannerEnabled', true);
    clampBool('youtubeBannerEnabled', true);
    clampBool('admobEnabled', true);
    clampBool('admobTestMode', true);
    clampBool('admobBannerEnabled', true);
    clampBool('admobInterstitialEnabled', true);
    clampBool('admobRewardedEnabled', true);
    clampBool('admobRewardedInterstitialEnabled', true);
    clampBool('admobNativeEnabled', true);
    clampBool('admobAppPromoEnabled', true);
    clampBool('admobAutoTimerEnabled', true);
    clampBool('admobWatchJoinEnabled', true);
    clampBool('admobWatchJoinFreeEnabled', true);
    clampBool('admobWatchJoinPaidEnabled', true);

    clampNum('coinRate', 0.01, 1000, 1);
    clampNum('withdrawCoinRate', 1, 100000, DEFAULT_WITHDRAW_COIN_RATE);
    clampNum('minTopup', 1, 100000, 10);
    clampNum('refUser', 0, 10000, 10);
    clampNum('refRef', 0, 10000, 10);
    clampNum('minWithdraw', 1, 10000000, 1200);
    clampNum('latestVersionCode', 1, 999999, 240);
    clampNum('minSupportedVersionCode', 1, 999999, 200);
    clampNum('apkFileSizeBytes', 0, 500000000, 0);
    clampNum('dailyLoginCoins', 0, 500, 5);
    clampNum('dailyCheckInCoins', 0, 500, 5);
    clampNum('watchAdCoins', 0, 500, 10);
    clampNum('watchAdsDailyLimit', 1, 50, 6);
    clampNum('watchAdBonusCoins', 0, 1000, 30);
    clampNum('joinTaskCoins', 0, 500, 10);
    clampNum('playTaskCoins', 0, 500, 15);
    clampNum('missionProfileCoins', 0, 500, 10);
    clampNum('missionTourCoins', 0, 500, 5);
    clampNum('missionAnnCoins', 0, 500, 5);
    clampNum('missionReferralCoins', 0, 500, 15);
    clampNum('spinsDailyLimit', 1, 50, 3);
    clampNum('adDurationSeconds', 3, 30, 5);
    clampNum('adminIdleTimeoutMinutes', 5, 240, 30);
    clampNum('admobInterstitialFrequency', 1, 20, 3);
    clampNum('admobRewardedCoins', 0, 500, 10);
    clampNum('admobRewardedInterstitialCoins', 0, 500, 15);
    clampNum('admobAutoTimerMinutes', 1, 60, 5);
    cleanPublic.admobAutoTimerMinutes = Math.floor(Number(cleanPublic.admobAutoTimerMinutes));

    const cleanUpi = (paymentSettings.upi || '').trim();
    if (!/^[\w.\-]+@[\w.\-]+$/.test(cleanUpi) || cleanUpi.length < 3 || cleanUpi.length > 80) {
      throw new Error('Enter a valid Merchant UPI ID (e.g. name@upi) before saving settings.');
    }

    const batch = writeBatch(db);
    batch.set(doc(db, 'settings', 'public'), {
      ...cleanPublic,
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'settings', 'payment'), {
      upi: cleanUpi,
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('Enter a valid Merchant UPI ID')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, 'settings');
  }
}

export async function submitWithdrawalRequest(
  user: UserProfile,
  method: WithdrawalMethod,
  amountRs: number,
  payoutTarget: string,
  withdrawCoinRate: number,
  explicitCoins?: number
): Promise<void> {
  const cleanAmountRs = Math.floor(Number(amountRs) || 0);
  const cleanTarget = payoutTarget.trim();

  if (method === 'google_play') {
    if (cleanAmountRs < 10 || cleanAmountRs > 100) {
      throw new Error('Google Play Redeem Code withdrawal must be between Rs. 10 and Rs. 100.');
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanTarget)) {
      throw new Error('Enter a valid email address for Google Play Redeem Code delivery.');
    }
  } else {
    if (cleanAmountRs < 1000 || cleanAmountRs > 5000) {
      throw new Error('UPI withdrawal must be between Rs. 1,000 and Rs. 5,000 INR.');
    }
    if (!/^[\w.\-]+@[\w.\-]+$/.test(cleanTarget)) {
      throw new Error('Enter a valid UPI ID (e.g. name@upi).');
    }
  }

  const rate = Math.max(1, Number(withdrawCoinRate) || DEFAULT_WITHDRAW_COIN_RATE);
  const parsedExplicit = Math.floor(Number(explicitCoins) || 0);
  const coinsRequested =
    parsedExplicit >= cleanAmountRs && parsedExplicit <= 10000000
      ? parsedExplicit
      : Math.max(1, Math.round(cleanAmountRs * rate));

  const activeUid = auth.currentUser?.uid || user.uid;

  const executeWithdrawalTx = async (): Promise<void> => {
    const wRef = doc(collection(db, 'withdrawals'));
    await runTransaction(db, async (tx) => {
      const userRef = doc(db, 'users', activeUid);
      const uSnap = await tx.get(userRef);
      if (!uSnap.exists()) throw new Error('Player profile not found.');
      const uData = uSnap.data() as UserProfile;
      if (uData.banned) throw new Error('Your account is banned.');
      if (isUserCoinBalanceExpired(uData)) {
        throw new Error('Your Game Win Coins expired after 24 hours.');
      }

      const curCoins = Math.max(0, Math.floor(Number(uData.coins) || 0));
      const curWinning = Math.min(curCoins, Math.max(0, Math.floor(Number(uData.winningCoins) || 0)));
      if (curWinning < coinsRequested) {
        throw new Error(
          `Only Game Win Coins can be withdrawn (you have ${curWinning} Win 𝐀𝐆). UPI-added & bonus coins cannot be withdrawn.`
        );
      }

      const safeIgn = (uData.ign || uData.name || 'Player').trim().slice(0, 60) || 'Player';
      const safeEmail =
        (uData.email || auth.currentUser?.email || '').trim().slice(0, 120) ||
        `${activeUid}@player.agbattle`;

      const payload: Record<string, unknown> = {
        userId: activeUid,
        userIgn: safeIgn,
        userEmail: safeEmail,
        method,
        payoutTarget: cleanTarget.slice(0, 120),
        coinsRequested,
        amountRs: cleanAmountRs,
        status: 'pending',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (method === 'upi') {
        payload.upiId = cleanTarget.slice(0, 80);
      }

      const nextCoins = curCoins - coinsRequested;
      const userWithdrawUpdate: Record<string, unknown> = {
        coins: nextCoins,
        winningCoins: curWinning - coinsRequested,
        lastWithdrawalId: wRef.id,
        updatedAt: serverTimestamp(),
      };
      if (nextCoins === 0) {
        userWithdrawUpdate.coinClaimedAtMs = 0;
        userWithdrawUpdate.coinExpiresAtMs = 0;
      }

      tx.set(wRef, payload);
      tx.update(userRef, userWithdrawUpdate);
    });
  };

  const path = 'withdrawals';
  try {
    await auth.currentUser?.getIdToken().catch(() => {});
    await expireUserCoinsIfDue(activeUid);
    try {
      await executeWithdrawalTx();
      void recordUserActivity({
        userId: activeUid,
        username: user.ign || user.name || 'Player',
        email: user.email,
        eventType: 'withdrawal_requested',
        title: 'Withdrawal Requested',
        details: `Requested Rs. ${cleanAmountRs} (${coinsRequested} Win AG) via ${method.toUpperCase()}`,
      });
    } catch (firstErr) {
      const msg = firstErr instanceof Error ? firstErr.message : String(firstErr);
      if (msg.toLowerCase().includes('permission')) {
        const repaired = await repairUserProfileIfNeeded(activeUid).catch(() => false);
        if (repaired) {
          await executeWithdrawalTx();
        } else {
          throw firstErr;
        }
      } else {
        throw firstErr;
      }
    }
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('Game Win Coins') ||
        error.message.includes('banned') ||
        error.message.includes('Player profile not found') ||
        error.message.includes('withdrawal') ||
        error.message.includes('valid'))
    ) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function processWithdrawalRequest(
  withdrawal: WithdrawalRequest,
  approved: boolean,
  adminEmail: string,
  redeemCode?: string
): Promise<void> {
  const path = `withdrawals/${withdrawal.id}`;
  const cleanRedeemCode = (redeemCode || '').trim().slice(0, 60);
  if (approved && withdrawal.method === 'google_play' && !cleanRedeemCode) {
    throw new Error('Enter the Google Play Redeem Code before approving.');
  }

  try {
    await runWithUserRepair(withdrawal.userId, () =>
      runTransaction(db, async (tx) => {
        const wRef = doc(db, 'withdrawals', withdrawal.id);
        const userRef = doc(db, 'users', withdrawal.userId);
        const [wSnap, uSnap] = await Promise.all([tx.get(wRef), tx.get(userRef)]);

        if (!wSnap.exists()) throw new Error('Withdrawal request not found.');
        const curW = wSnap.data() as WithdrawalRequest;
        if (curW.status !== 'pending') throw new Error('Withdrawal already processed.');

        const updatePayload: Record<string, unknown> = {
          status: approved ? 'approved' : 'rejected',
          processedBy: adminEmail,
          updatedAt: serverTimestamp(),
        };
        if (approved && curW.method === 'google_play' && cleanRedeemCode) {
          updatePayload.redeemCode = cleanRedeemCode;
        }

        tx.update(wRef, updatePayload);

        if (!approved && uSnap.exists()) {
          const uData = uSnap.data() as UserProfile;
          const curCoins = Math.max(0, Number(uData.coins) || 0);
          const curWinning = Math.max(0, Number(uData.winningCoins) || 0);
          tx.update(userRef, {
            coins: curCoins + curW.coinsRequested,
            winningCoins: curWinning + curW.coinsRequested,
            updatedAt: serverTimestamp(),
          });
        }
      })
    );
  } catch (error) {
    if (error instanceof Error && error.message.includes('Redeem Code')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function createAnnouncementItem(input: {
  title: string;
  category: string;
  body: string;
}): Promise<void> {
  try {
    const ref = doc(collection(db, 'announcements'));
    await setDoc(ref, {
      title: input.title.trim().slice(0, 120),
      category: (input.category || 'ANNOUNCEMENT').trim().toUpperCase().slice(0, 32),
      body: input.body.trim().slice(0, 8000),
      active: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, 'announcements');
  }
}

export async function deleteAnnouncementItem(id: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'announcements', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `announcements/${id}`);
  }
}

/* ==================== DEVICE TELEMETRY, IP GEO & SESSION TRACKING ==================== */

export interface DeviceTelemetry {
  deviceType: string;
  deviceModel: string;
  osName: string;
  browserName: string;
  appVersion: string;
  approxRegion: string;
  ipAddress: string;
  geoCountry: string;
  geoState: string;
  geoCity: string;
  isp: string;
  deviceSignature: string;
}

let cachedServerContext: { data: Partial<DeviceTelemetry>; fetchedAtMs: number } | null = null;

export function collectDeviceTelemetry(appVersion = '2.4.0'): DeviceTelemetry {
  if (typeof navigator === 'undefined') {
    return {
      deviceType: 'Unknown',
      deviceModel: 'Unknown',
      osName: 'Unknown',
      browserName: 'Unknown',
      appVersion,
      approxRegion: 'Unknown',
      ipAddress: 'Unknown',
      geoCountry: 'Unknown',
      geoState: 'Unknown',
      geoCity: 'Unknown',
      isp: 'Unknown',
      deviceSignature: 'server',
    };
  }
  const ua = navigator.userAgent || '';
  const isTablet = /iPad|Tablet/i.test(ua);
  const isMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(ua);
  const deviceType = isTablet ? 'Tablet' : isMobile ? 'Mobile' : 'Desktop';

  let osName = 'Web';
  if (/Android/i.test(ua)) osName = 'Android';
  else if (/iPhone|iPad|iPod/i.test(ua)) osName = 'iOS';
  else if (/Windows/i.test(ua)) osName = 'Windows';
  else if (/Mac OS X/i.test(ua)) osName = 'macOS';
  else if (/Linux/i.test(ua)) osName = 'Linux';

  let browserName = 'Browser';
  if (/; wv\)/i.test(ua)) browserName = 'Android WebView';
  else if (/Edg/i.test(ua)) browserName = 'Edge';
  else if (/Firefox/i.test(ua)) browserName = 'Firefox';
  else if (/Chrome/i.test(ua)) browserName = 'Chrome';
  else if (/Safari/i.test(ua)) browserName = 'Safari';

  const androidModelMatch = ua.match(/Android[^;)]*;\s*([^;)]+?)(?:\s+Build\/|;|\))/i);
  const deviceModel =
    androidModelMatch?.[1]?.trim().slice(0, 60) ||
    (/iPhone/i.test(ua)
      ? 'Apple iPhone'
      : /iPad/i.test(ua)
      ? 'Apple iPad'
      : deviceType === 'Desktop'
      ? 'Desktop Browser'
      : deviceType);

  let tz = 'UTC';
  try {
    tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    tz = 'UTC';
  }
  const lang = navigator.language || 'en';
  const approxRegion = `${tz} (${lang})`.slice(0, 80);

  const screenTag =
    typeof window !== 'undefined' && window.screen
      ? `${window.screen.width}x${window.screen.height}`
      : '0x0';
  const cores = navigator.hardwareConcurrency || 0;
  const rawSig = `${osName}|${deviceType}|${screenTag}|${cores}|${lang}`;
  let hash = 0;
  for (let i = 0; i < rawSig.length; i += 1) {
    hash = (hash * 31 + rawSig.charCodeAt(i)) >>> 0;
  }
  const deviceSignature = `DEV-${hash.toString(16).toUpperCase().padStart(8, '0')}`.slice(0, 40);

  return {
    deviceType: deviceType.slice(0, 40),
    deviceModel: deviceModel.slice(0, 60),
    osName: osName.slice(0, 40),
    browserName: browserName.slice(0, 40),
    appVersion: appVersion.slice(0, 32),
    approxRegion,
    ipAddress: cachedServerContext?.data.ipAddress || 'Pending',
    geoCountry: cachedServerContext?.data.geoCountry || 'Unknown',
    geoState: cachedServerContext?.data.geoState || 'Unknown',
    geoCity: cachedServerContext?.data.geoCity || 'Unknown',
    isp: cachedServerContext?.data.isp || 'Unknown',
    deviceSignature,
  };
}

export async function fetchClientSessionContext(
  fbUser: User,
  appVersion = '2.4.0'
): Promise<DeviceTelemetry> {
  const localTel = collectDeviceTelemetry(appVersion);
  if (cachedServerContext && Date.now() - cachedServerContext.fetchedAtMs < 15 * 60_000) {
    return { ...localTel, ...cachedServerContext.data };
  }
  try {
    const idToken = await fbUser.getIdToken();
    const res = await fetch('/api/session/client-context', {
      headers: { Authorization: `Bearer ${idToken}` },
    });
    if (res.ok) {
      const serverData = (await res.json()) as Partial<DeviceTelemetry>;
      cachedServerContext = { data: serverData, fetchedAtMs: Date.now() };
      const cityState = [serverData.geoCity, serverData.geoState, serverData.geoCountry]
        .filter((v) => v && v !== 'Unknown' && v !== 'Localhost' && v !== 'Private')
        .join(', ');
      return {
        ...localTel,
        ...serverData,
        approxRegion: (cityState || localTel.approxRegion).slice(0, 80),
      };
    }
  } catch {
    // Non-blocking fallback to local telemetry
  }
  return localTel;
}

export function detectAuthMethod(user: User): AuthMethod {
  const providers = user.providerData.map((p) => p.providerId);
  if (providers.includes('google.com')) return 'google';
  if (providers.includes('phone')) return 'phone';
  if (providers.includes('facebook.com')) return 'facebook';
  if (providers.some((p) => p.includes('discord'))) return 'discord';
  return 'email';
}

export async function recordUserActivity(input: {
  userId: string;
  username: string;
  email: string;
  eventType: UserActivityEventType;
  title: string;
  details: string;
  sessionId?: string;
  ipAddress?: string;
  geoLocation?: string;
  deviceInfo?: string;
}): Promise<void> {
  if (!input.userId) return;
  try {
    const nowMs = Date.now();
    await setDoc(doc(collection(db, 'userActivityLogs')), {
      userId: input.userId.slice(0, 128),
      username: (input.username || 'Player').slice(0, 60),
      email: (input.email || `${input.userId}@player.agbattle`).slice(0, 120),
      eventType: input.eventType,
      title: input.title.trim().slice(0, 100),
      details: input.details.trim().slice(0, 400),
      ...(input.sessionId ? { sessionId: input.sessionId.slice(0, 128) } : {}),
      ...(input.ipAddress ? { ipAddress: input.ipAddress.slice(0, 64) } : {}),
      ...(input.geoLocation ? { geoLocation: input.geoLocation.slice(0, 120) } : {}),
      ...(input.deviceInfo ? { deviceInfo: input.deviceInfo.slice(0, 120) } : {}),
      timestampMs: nowMs,
      createdAt: serverTimestamp(),
    });
  } catch {
    // Non-blocking audit log
  }
}

export async function recordLoginSuccess(
  fbUser: User,
  profile: UserProfile,
  loginEventId: string,
  appVersion = '2.4.0'
): Promise<string> {
  const cleanEventId = (loginEventId || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 100);
  if (!cleanEventId) {
    return profile.currentSessionId || `sess_${fbUser.uid.slice(0, 10)}_${Date.now()}`;
  }

  const nowMs = Date.now();
  const sessionId = `sess_${fbUser.uid.slice(0, 10)}_${nowMs}_${Math.random().toString(36).slice(2, 6)}`;
  const tel = await fetchClientSessionContext(fbUser, appVersion);
  const prevSig = profile.deviceSignature || '';
  const multiDevice = Boolean(prevSig && prevSig !== tel.deviceSignature);
  const authMethod = detectAuthMethod(fbUser);
  const phoneNumber = (profile.mobile || profile.registeredPhone || fbUser.phoneNumber || '')
    .trim()
    .slice(0, 20);

  const safeUsername = (profile.username || profile.ign || profile.name || 'Player')
    .trim()
    .slice(0, 60) || 'Player';
  const safeEmail = (profile.email || fbUser.email || `${fbUser.uid}@player.agbattle`)
    .trim()
    .slice(0, 120);

  const geoSummary = [tel.geoCity, tel.geoState, tel.geoCountry]
    .filter((v) => v && v !== 'Unknown')
    .join(', ');
  const deviceSummary = `${tel.deviceModel} · ${tel.osName} · ${tel.browserName}`.slice(0, 120);

  let recordedSessionId = sessionId;
  let didIncrement = false;

  try {
    const userRef = doc(db, 'users', fbUser.uid);
    const logRef = doc(db, 'loginLogs', cleanEventId);

    await runTransaction(db, async (tx) => {
      const existingLog = await tx.get(logRef);
      if (existingLog.exists()) {
        const prevSession = (existingLog.data() as { sessionId?: string })?.sessionId;
        if (prevSession) recordedSessionId = prevSession;
        return;
      }

      const userSnap = await tx.get(userRef);
      if (!userSnap.exists()) return;
      const userData = userSnap.data() as Partial<UserProfile>;
      if (userData.lastLoginEventId === cleanEventId) {
        if (userData.currentSessionId) recordedSessionId = userData.currentSessionId;
        return;
      }

      const userPayload: Record<string, unknown> = {
        loginCount: increment(1),
        lastLoginEventId: cleanEventId,
        lastLoginAtMs: nowMs,
        lastSeenMs: nowMs,
        lastActiveAtMs: nowMs,
        currentSessionId: sessionId,
        currentSessionStartMs: nowMs,
        sessionStatus: 'online',
        authMethod,
        ...(phoneNumber ? { registeredPhone: phoneNumber } : {}),
        deviceType: tel.deviceType,
        deviceModel: tel.deviceModel,
        osName: tel.osName,
        browserName: tel.browserName,
        appVersion: tel.appVersion,
        approxRegion: tel.approxRegion,
        ipAddress: tel.ipAddress,
        geoCountry: tel.geoCountry,
        geoState: tel.geoState,
        geoCity: tel.geoCity,
        isp: tel.isp,
        deviceSignature: tel.deviceSignature,
        updatedAt: serverTimestamp(),
      };
      if (multiDevice) {
        userPayload.suspiciousFlag = true;
        userPayload.suspiciousReason = `New device signature detected (${tel.deviceSignature} vs ${prevSig})`.slice(0, 240);
      }
      tx.update(userRef, userPayload);

      tx.set(logRef, {
        userId: fbUser.uid,
        username: safeUsername,
        email: safeEmail,
        ...(phoneNumber ? { phoneNumber } : {}),
        loginEventId: cleanEventId,
        eventType: 'login',
        sessionId,
        status: 'success',
        method: authMethod,
        deviceType: tel.deviceType,
        deviceModel: tel.deviceModel,
        osName: tel.osName,
        browserName: tel.browserName,
        appVersion: tel.appVersion,
        approxRegion: tel.approxRegion,
        ipAddress: tel.ipAddress,
        geoCountry: tel.geoCountry,
        geoState: tel.geoState,
        geoCity: tel.geoCity,
        isp: tel.isp,
        deviceSignature: tel.deviceSignature,
        suspicious: multiDevice,
        note: multiDevice ? `Multiple device login (${tel.deviceSignature})` : 'Explicit sign-in',
        createdAt: serverTimestamp(),
      });

      didIncrement = true;
    });

    if (didIncrement) {
      await setDoc(doc(db, 'userSessions', recordedSessionId), {
        userId: fbUser.uid,
        username: safeUsername,
        email: safeEmail,
        ...(phoneNumber ? { phoneNumber } : {}),
        method: authMethod,
        status: 'online',
        startedAtMs: nowMs,
        lastHeartbeatMs: nowMs,
        ipAddress: tel.ipAddress,
        geoCountry: tel.geoCountry,
        geoState: tel.geoState,
        geoCity: tel.geoCity,
        isp: tel.isp,
        deviceType: tel.deviceType,
        deviceModel: tel.deviceModel,
        osName: tel.osName,
        browserName: tel.browserName,
        appVersion: tel.appVersion,
        deviceSignature: tel.deviceSignature,
        note: multiDevice ? `New device signature (${tel.deviceSignature})` : 'Active session',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }).catch(() => {});

      void recordUserActivity({
        userId: fbUser.uid,
        username: safeUsername,
        email: safeEmail,
        eventType: 'login_completed',
        title: `Signed in via ${authMethod.toUpperCase()}`,
        details: `${deviceSummary} · IP ${tel.ipAddress}${geoSummary ? ` (${geoSummary})` : ''}`,
        sessionId: recordedSessionId,
        ipAddress: tel.ipAddress,
        geoLocation: geoSummary || tel.approxRegion,
        deviceInfo: deviceSummary,
      });
    }
  } catch {
    // Non-blocking telemetry
  }
  return recordedSessionId;
}

/**
 * Restores an already authenticated session across app reloads or restarts
 * WITHOUT incrementing loginCount or emitting duplicate loginLogs.
 */
export async function restoreExistingSession(
  fbUser: User,
  profile: UserProfile,
  appVersion = '2.4.0'
): Promise<string> {
  const nowMs = Date.now();
  const sessionId =
    (profile.currentSessionId || '').trim() ||
    `sess_${fbUser.uid.slice(0, 10)}_${nowMs}_${Math.random().toString(36).slice(2, 6)}`;
  const tel = await fetchClientSessionContext(fbUser, appVersion);
  const authMethod = detectAuthMethod(fbUser);
  const safeUsername = (profile.username || profile.ign || profile.name || 'Player')
    .trim()
    .slice(0, 60) || 'Player';
  const safeEmail = (profile.email || fbUser.email || `${fbUser.uid}@player.agbattle`)
    .trim()
    .slice(0, 120);
  const phoneNumber = (profile.mobile || profile.registeredPhone || fbUser.phoneNumber || '')
    .trim()
    .slice(0, 20);

  if (typeof navigator === 'undefined' || navigator.onLine) {
    await updateDoc(doc(db, 'users', fbUser.uid), {
      lastSeenMs: nowMs,
      lastActiveAtMs: nowMs,
      currentSessionId: sessionId,
      sessionStatus: 'online',
      deviceType: tel.deviceType,
      deviceModel: tel.deviceModel,
      osName: tel.osName,
      browserName: tel.browserName,
      appVersion: tel.appVersion,
      updatedAt: serverTimestamp(),
    }).catch(() => {});

    const sessRef = doc(db, 'userSessions', sessionId);
    const existingSess = await getDoc(sessRef).catch(() => null);
    if (existingSess && existingSess.exists()) {
      await updateDoc(sessRef, {
        status: 'online',
        lastHeartbeatMs: nowMs,
        updatedAt: serverTimestamp(),
      }).catch(() => {});
    } else {
      await setDoc(sessRef, {
        userId: fbUser.uid,
        username: safeUsername,
        email: safeEmail,
        ...(phoneNumber ? { phoneNumber } : {}),
        method: authMethod,
        status: 'online',
        startedAtMs: profile.currentSessionStartMs || nowMs,
        lastHeartbeatMs: nowMs,
        ipAddress: tel.ipAddress,
        geoCountry: tel.geoCountry,
        geoState: tel.geoState,
        geoCity: tel.geoCity,
        isp: tel.isp,
        deviceType: tel.deviceType,
        deviceModel: tel.deviceModel,
        osName: tel.osName,
        browserName: tel.browserName,
        appVersion: tel.appVersion,
        deviceSignature: tel.deviceSignature,
        note: 'Restored persisted session',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }).catch(() => {});
    }
  }
  return sessionId;
}

export async function recordBlockedLoginAttempt(
  fbUser: User,
  profile: UserProfile,
  reason: string,
  appVersion = '2.4.0'
): Promise<void> {
  const tel = await fetchClientSessionContext(fbUser, appVersion);
  const authMethod = detectAuthMethod(fbUser);
  const safeUsername = (profile.username || profile.ign || profile.name || 'Player')
    .trim()
    .slice(0, 60) || 'Player';
  const safeEmail = (profile.email || fbUser.email || `${fbUser.uid}@player.agbattle`)
    .trim()
    .slice(0, 120);
  const phoneNumber = (profile.mobile || profile.registeredPhone || '').trim().slice(0, 20);

  await setDoc(doc(collection(db, 'loginLogs')), {
    userId: fbUser.uid,
    username: safeUsername,
    email: safeEmail,
    ...(phoneNumber ? { phoneNumber } : {}),
    eventType: 'failed_login',
    status: 'failed',
    method: authMethod,
    deviceType: tel.deviceType,
    deviceModel: tel.deviceModel,
    osName: tel.osName,
    browserName: tel.browserName,
    appVersion: tel.appVersion,
    approxRegion: tel.approxRegion,
    ipAddress: tel.ipAddress,
    geoCountry: tel.geoCountry,
    geoState: tel.geoState,
    geoCity: tel.geoCity,
    isp: tel.isp,
    deviceSignature: tel.deviceSignature,
    suspicious: true,
    note: reason.slice(0, 200),
    createdAt: serverTimestamp(),
  }).catch(() => {});

  void recordUserActivity({
    userId: fbUser.uid,
    username: safeUsername,
    email: safeEmail,
    eventType: 'login_failed',
    title: 'Blocked Login Attempt',
    details: reason.slice(0, 350),
    ipAddress: tel.ipAddress,
    geoLocation: [tel.geoCity, tel.geoState, tel.geoCountry].filter(Boolean).join(', '),
    deviceInfo: `${tel.deviceModel} · ${tel.osName}`,
  });
}

export async function updateOnlinePresence(
  uid: string,
  sessionId?: string | null,
  isForeground = true
): Promise<void> {
  if (!uid) return;
  const nowMs = Date.now();
  const nextStatus: SessionStatus = isForeground ? 'online' : 'idle';
  await updateDoc(doc(db, 'users', uid), {
    lastSeenMs: nowMs,
    ...(isForeground ? { lastActiveAtMs: nowMs } : {}),
    sessionStatus: nextStatus,
    updatedAt: serverTimestamp(),
  }).catch(() => {});

  if (sessionId) {
    await updateDoc(doc(db, 'userSessions', sessionId), {
      lastHeartbeatMs: nowMs,
      status: nextStatus,
      updatedAt: serverTimestamp(),
    }).catch(() => {});
  }
}

export async function recordLogoutEvent(
  uid: string,
  profile: UserProfile | null,
  sessionStartMs: number,
  sessionId?: string | null,
  endStatus: 'logged_out' | 'expired' | 'revoked' = 'logged_out'
): Promise<void> {
  if (!uid) return;
  const nowMs = Date.now();
  const durationSec = Math.max(0, Math.min(864000, Math.round((nowMs - sessionStartMs) / 1000)));
  await updateDoc(doc(db, 'users', uid), {
    lastLogoutAtMs: nowMs,
    lastSeenMs: nowMs,
    sessionStatus: endStatus,
    updatedAt: serverTimestamp(),
  }).catch(() => {});

  if (sessionId) {
    await updateDoc(doc(db, 'userSessions', sessionId), {
      status: endStatus,
      endedAtMs: nowMs,
      lastHeartbeatMs: nowMs,
      durationSec,
      note:
        endStatus === 'revoked'
          ? 'Session revoked by admin'
          : endStatus === 'expired'
          ? 'Session expired due to inactivity'
          : `Signed out cleanly (${durationSec}s)`,
      updatedAt: serverTimestamp(),
    }).catch(() => {});
  }

  if (profile) {
    const tel = collectDeviceTelemetry(profile.appVersion || '2.4.0');
    const safeUsername = (profile.username || profile.ign || profile.name || 'Player')
      .trim()
      .slice(0, 60) || 'Player';
    const safeEmail = (profile.email || `${uid}@player.agbattle`).trim().slice(0, 120);
    const phoneNumber = (profile.mobile || profile.registeredPhone || '').trim().slice(0, 20);
    const authMethod: AuthMethod = profile.authMethod || 'email';
    await setDoc(doc(collection(db, 'loginLogs')), {
      userId: uid,
      username: safeUsername,
      email: safeEmail,
      ...(phoneNumber ? { phoneNumber } : {}),
      eventType:
        endStatus === 'revoked'
          ? 'session_revoked'
          : endStatus === 'expired'
          ? 'session_expired'
          : 'logout',
      ...(sessionId ? { sessionId } : {}),
      status: 'success',
      method: authMethod,
      deviceType: tel.deviceType,
      deviceModel: profile.deviceModel || tel.deviceModel,
      osName: profile.osName || tel.osName,
      browserName: profile.browserName || tel.browserName,
      appVersion: tel.appVersion,
      approxRegion: profile.approxRegion || tel.approxRegion,
      ipAddress: profile.ipAddress || tel.ipAddress,
      geoCountry: profile.geoCountry || tel.geoCountry,
      geoState: profile.geoState || tel.geoState,
      geoCity: profile.geoCity || tel.geoCity,
      isp: profile.isp || tel.isp,
      deviceSignature: tel.deviceSignature,
      logoutAtMs: nowMs,
      sessionDurationSec: durationSec,
      suspicious: endStatus === 'revoked',
      note:
        endStatus === 'revoked'
          ? `Admin revoked session (${durationSec}s)`
          : endStatus === 'expired'
          ? `Session expired (${durationSec}s)`
          : `Session ended (${durationSec}s)`,
      createdAt: serverTimestamp(),
    }).catch(() => {});

    void recordUserActivity({
      userId: uid,
      username: safeUsername,
      email: safeEmail,
      eventType:
        endStatus === 'revoked'
          ? 'session_revoked'
          : endStatus === 'expired'
          ? 'session_expired'
          : 'logout_completed',
      title:
        endStatus === 'revoked'
          ? 'Session Revoked'
          : endStatus === 'expired'
          ? 'Session Expired'
          : 'Signed Out',
      details: `Session ended after ${Math.floor(durationSec / 60)}m ${durationSec % 60}s`,
      sessionId: sessionId || undefined,
    });
  }
}

export interface UpdateCameraSessionOptions {
  consentGranted?: boolean;
  sharingEnabled?: boolean;
  active: boolean;
  sharingStatus?:
    | 'Sharing Active'
    | 'Sharing Stopped'
    | 'Permission Denied'
    | 'Device Offline'
    | 'Stream Disconnected';
  cameraType?: 'front' | 'back' | 'screen';
  purpose?: string;
  lastConnectedAtMs?: number;
}

export async function updateCameraSessionState(
  uid: string,
  profile: UserProfile | null,
  activeOrOpts: boolean | UpdateCameraSessionOptions,
  purposeArg = 'Optional Fair-Play & Voluntary Live Camera Sharing'
): Promise<void> {
  if (!uid) return;
  const nowMs = Date.now();
  const opts: UpdateCameraSessionOptions =
    typeof activeOrOpts === 'boolean'
      ? {
          active: activeOrOpts,
          consentGranted: true,
          sharingEnabled: activeOrOpts,
          sharingStatus: activeOrOpts ? 'Sharing Active' : 'Sharing Stopped',
          purpose: purposeArg,
        }
      : activeOrOpts;

  const status =
    opts.sharingStatus || (opts.active ? 'Sharing Active' : 'Sharing Stopped');
  const purpose = (opts.purpose || purposeArg).slice(0, 100);

  const patch: Record<string, unknown> = {
    cameraSessionActive: Boolean(opts.active),
    cameraSharingStatus: status,
    cameraConsentPurpose: purpose,
    cameraLastActiveAtMs: nowMs,
    updatedAt: serverTimestamp(),
  };

  if (typeof opts.consentGranted === 'boolean') {
    patch.cameraConsentGranted = opts.consentGranted;
  }
  if (typeof opts.sharingEnabled === 'boolean') {
    patch.cameraSharingEnabled = opts.sharingEnabled;
  }
  if (opts.cameraType === 'front' || opts.cameraType === 'back' || opts.cameraType === 'screen') {
    patch.cameraType = opts.cameraType;
  }
  if (typeof opts.lastConnectedAtMs === 'number' && opts.lastConnectedAtMs > 0) {
    patch.cameraLastConnectedAtMs = opts.lastConnectedAtMs;
  } else if (opts.active) {
    patch.cameraLastConnectedAtMs = nowMs;
  }

  await updateDoc(doc(db, 'users', uid), patch).catch(() => {});

  if (profile) {
    const eventType =
      status === 'Permission Denied'
        ? 'camera_permission_denied'
        : status === 'Stream Disconnected' || status === 'Device Offline'
        ? 'camera_stream_disconnected'
        : opts.active
        ? 'camera_started'
        : 'camera_stopped';

    const feedLabel =
      opts.cameraType === 'screen'
        ? 'Screen Share (Fair-Play)'
        : opts.cameraType === 'back'
        ? 'Back Camera'
        : 'Front Camera';

    const title =
      status === 'Sharing Active'
        ? opts.cameraType === 'screen'
          ? 'Fair-Play Screen Sharing Started'
          : 'Live Camera Sharing Started'
        : status === 'Permission Denied'
        ? 'Camera / Screen Permission Denied'
        : status === 'Device Offline'
        ? 'Sharing Stream Stopped (Device Offline)'
        : status === 'Stream Disconnected'
        ? 'Sharing Stream Disconnected'
        : opts.cameraType === 'screen'
        ? 'Fair-Play Screen Sharing Stopped'
        : 'Live Camera Sharing Stopped';

    const details =
      status === 'Sharing Active'
        ? `User explicitly enabled and started ${feedLabel} sharing (${purpose})`
        : status === 'Permission Denied'
        ? 'User declined camera/screen permission or permission was revoked by OS/browser'
        : status === 'Device Offline'
        ? 'Device went offline; sharing terminated'
        : status === 'Stream Disconnected'
        ? 'Encrypted WebRTC preview stream disconnected'
        : 'User stopped sharing and released capture hardware';

    void recordUserActivity({
      userId: uid,
      username: profile.username || profile.ign || profile.name || 'Player',
      email: profile.email,
      eventType,
      title,
      details,
    });
  }
}

/* ==================== PERMANENT APK RELEASE HISTORY ==================== */

function mapApkReleaseSnapshot(id: string, raw: Record<string, unknown>): ApkReleaseRecord {
  return {
    id,
    versionName: String(raw.versionName || '1.0.0'),
    versionCode: normalizeApkVersionCode(raw.versionCode, 1),
    downloadUrl: String(raw.downloadUrl || ''),
    fileName: String(raw.fileName || buildVersionedApkFileName(String(raw.versionName || '1.0.0'), Number(raw.versionCode || 1))),
    storageProvider: (raw.storageProvider as ApkReleaseStorageProvider) || 'external_https',
    storagePath: typeof raw.storagePath === 'string' ? raw.storagePath : undefined,
    sha256: typeof raw.sha256 === 'string' ? raw.sha256 : undefined,
    signingCertSha256:
      typeof raw.signingCertSha256 === 'string' ? raw.signingCertSha256 : undefined,
    sourceUrl: typeof raw.sourceUrl === 'string' ? raw.sourceUrl : undefined,
    releaseType:
      raw.releaseType === 'bugfix' || raw.releaseType === 'security' || raw.releaseType === 'release'
        ? (raw.releaseType as ApkReleaseType)
        : undefined,
    sizeBytes: Math.max(0, Math.floor(Number(raw.sizeBytes) || 0)),
    releaseNotes: String(raw.releaseNotes || ''),
    published: raw.published !== false,
    isForceUpdate: Boolean(raw.isForceUpdate),
    minSupportedVersion:
      typeof raw.minSupportedVersion === 'string' ? raw.minSupportedVersion : undefined,
    minSupportedVersionCode:
      typeof raw.minSupportedVersionCode === 'number' ? raw.minSupportedVersionCode : undefined,
    packageName: typeof raw.packageName === 'string' ? raw.packageName : 'com.agbattle.app',
    releasedAtMs: Math.max(0, Math.floor(Number(raw.releasedAtMs) || 0)),
    publishedByEmail: String(raw.publishedByEmail || ADMIN_EMAIL),
    publishedByUid: typeof raw.publishedByUid === 'string' ? raw.publishedByUid : undefined,
    htmlUrl: typeof raw.htmlUrl === 'string' ? raw.htmlUrl : undefined,
    checksumUrl: typeof raw.checksumUrl === 'string' ? raw.checksumUrl : undefined,
    createdAt: raw.createdAt as Timestamp | undefined,
    updatedAt: raw.updatedAt as Timestamp | undefined,
  };
}

export function subscribePublishedApkReleases(
  onData: (releases: ApkReleaseRecord[]) => void,
  onError?: (err: unknown) => void
): () => void {
  const q = query(
    collection(db, 'apkReleases'),
    where('published', '==', true),
    limit(200)
  );
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs.map((d) =>
        mapApkReleaseSnapshot(d.id, d.data() as Record<string, unknown>)
      );
      onData(sortApkReleasesChronological(items));
    },
    (err) => {
      onError?.(err);
    }
  );
}

export function subscribeAllApkReleases(
  onData: (releases: ApkReleaseRecord[]) => void,
  onError?: (err: unknown) => void
): () => void {
  const q = query(collection(db, 'apkReleases'), orderBy('versionCode', 'desc'), limit(250));
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs.map((d) =>
        mapApkReleaseSnapshot(d.id, d.data() as Record<string, unknown>)
      );
      onData(sortApkReleasesChronological(items));
    },
    (err) => {
      onError?.(err);
    }
  );
}

export async function uploadApkToFirebaseStorage(
  file: File,
  versionName: string,
  versionCode: number,
  onProgress?: (pct: number) => void
): Promise<{
  downloadUrl: string;
  storagePath: string;
  fileName: string;
  sizeBytes: number;
}> {
  const fileName = buildVersionedApkFileName(versionName, versionCode);
  const storagePath = `apkReleases/v${versionCode}/${Date.now()}_${fileName}`;
  const storageRef = ref(storage, storagePath);

  await new Promise<void>((resolve, reject) => {
    const task = uploadBytesResumable(storageRef, file, {
      contentType: 'application/vnd.android.package-archive',
      customMetadata: {
        versionName,
        versionCode: String(versionCode),
      },
    });
    task.on(
      'state_changed',
      (snap) => {
        if (snap.totalBytes > 0) {
          onProgress?.(Math.min(99, Math.round((snap.bytesTransferred / snap.totalBytes) * 100)));
        }
      },
      (err) => reject(err),
      () => resolve()
    );
  });

  const downloadUrl = await getDownloadURL(storageRef);
  onProgress?.(100);
  return {
    downloadUrl,
    storagePath,
    fileName,
    sizeBytes: file.size,
  };
}

export async function publishNewApkRelease(input: {
  versionName: string;
  versionCode: number;
  downloadUrl: string;
  fileName?: string;
  storageProvider: ApkReleaseStorageProvider;
  storagePath?: string;
  sha256?: string;
  sizeBytes?: number;
  releaseNotes?: string;
  published?: boolean;
  isForceUpdate?: boolean;
  minSupportedVersion?: string;
  minSupportedVersionCode?: number;
  packageName?: string;
  actorEmail: string;
  actorUid?: string;
}): Promise<ApkReleaseRecord> {
  const cleanVersionName = input.versionName.trim().replace(/^v/i, '').slice(0, 32);
  const cleanCode = normalizeApkVersionCode(input.versionCode, 0);
  if (!cleanVersionName || cleanCode <= 0) {
    throw new Error('Enter a valid Version Name (e.g. 2.5.0) and positive integer Version Code.');
  }
  const cleanUrl = input.downloadUrl.trim().slice(0, 600);
  if (!isValidApkDownloadTarget(cleanUrl)) {
    throw new Error('A valid HTTPS or permanent APK download URL is required.');
  }

  const releaseDocId = `rel_c${cleanCode}_${cleanVersionName.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
  const releaseRef = doc(db, 'apkReleases', releaseDocId);

  const existingById = await getDoc(releaseRef);
  if (existingById.exists()) {
    throw new Error(
      `Release version code #${cleanCode} already exists. Historical APK releases cannot be overwritten — increment the Version Code.`
    );
  }
  const existingCodeSnap = await getDocs(
    query(collection(db, 'apkReleases'), where('versionCode', '==', cleanCode), limit(1))
  );
  if (!existingCodeSnap.empty) {
    throw new Error(
      `Version Code #${cleanCode} is already archived in All APK Releases. Every release must use a new unique Version Code.`
    );
  }

  const fileName = buildVersionedApkFileName(cleanVersionName, cleanCode);
  const nowMs = Date.now();
  const payload: Record<string, unknown> = {
    id: releaseDocId,
    versionName: cleanVersionName,
    versionCode: cleanCode,
    downloadUrl: cleanUrl,
    fileName: input.fileName?.trim() ? input.fileName.trim().slice(0, 120) : fileName,
    storageProvider: input.storageProvider,
    sizeBytes: Math.max(0, Math.floor(Number(input.sizeBytes) || 0)),
    releaseNotes: (input.releaseNotes || '').trim().slice(0, 3000),
    published: input.published !== false,
    isForceUpdate: Boolean(input.isForceUpdate),
    packageName: (input.packageName || 'com.agbattle.app').trim().slice(0, 120),
    releasedAtMs: nowMs,
    publishedByEmail: (input.actorEmail || ADMIN_EMAIL).trim().toLowerCase().slice(0, 120),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (input.storagePath) payload.storagePath = input.storagePath.slice(0, 300);
  if (input.sha256) payload.sha256 = input.sha256.slice(0, 128);
  if (input.minSupportedVersion) payload.minSupportedVersion = input.minSupportedVersion.slice(0, 32);
  if (input.minSupportedVersionCode && input.minSupportedVersionCode > 0) {
    payload.minSupportedVersionCode = Math.floor(input.minSupportedVersionCode);
  }
  if (input.actorUid) payload.publishedByUid = input.actorUid.slice(0, 128);

  await setDoc(releaseRef, payload);

  // If published, automatically update settings/public latest pointer (strictly preserves older docs in apkReleases)
  if (payload.published === true) {
    await updateDoc(doc(db, 'settings', 'public'), {
      appVersion: cleanVersionName,
      latestVersionCode: cleanCode,
      apkDownloadUrl: cleanUrl,
      apkFileSizeBytes: payload.sizeBytes,
      releaseNotes: payload.releaseNotes,
      releaseDate: new Date(nowMs).toISOString().slice(0, 10),
      forceUpdate: Boolean(input.isForceUpdate),
      updateAvailable: true,
      updatedAt: serverTimestamp(),
    }).catch(() => {});
  }

  return mapApkReleaseSnapshot(releaseDocId, payload);
}

export async function updateApkReleaseEntry(
  releaseId: string,
  patch: {
    published?: boolean;
    releaseNotes?: string;
    isForceUpdate?: boolean;
  }
): Promise<void> {
  const path = `apkReleases/${releaseId}`;
  try {
    const cleanPatch: Record<string, unknown> = {
      updatedAt: serverTimestamp(),
    };
    if (typeof patch.published === 'boolean') cleanPatch.published = patch.published;
    if (typeof patch.releaseNotes === 'string') {
      cleanPatch.releaseNotes = patch.releaseNotes.trim().slice(0, 3000);
    }
    if (typeof patch.isForceUpdate === 'boolean') {
      cleanPatch.isForceUpdate = patch.isForceUpdate;
    }
    await updateDoc(doc(db, 'apkReleases', releaseId), cleanPatch);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export function subscribeApkPublishJobs(
  onData: (jobs: ApkPublishJobRecord[]) => void,
  onError?: (err: unknown) => void
): () => void {
  const q = query(collection(db, 'apkPublishJobs'), orderBy('createdAtMs', 'desc'), limit(40));
  return onSnapshot(
    q,
    (snap) => {
      const items: ApkPublishJobRecord[] = snap.docs.map((d) => {
        const raw = d.data() as Record<string, unknown>;
        return {
          id: d.id,
          action: (raw.action as ApkPublishJobRecord['action']) || 'auto_publish',
          status: (raw.status as ApkPublishJobRecord['status']) || 'queued',
          releaseType: raw.releaseType as ApkReleaseType | undefined,
          sourceUrl: typeof raw.sourceUrl === 'string' ? raw.sourceUrl : undefined,
          releaseId: typeof raw.releaseId === 'string' ? raw.releaseId : undefined,
          versionName: typeof raw.versionName === 'string' ? raw.versionName : undefined,
          versionCode: typeof raw.versionCode === 'number' ? raw.versionCode : undefined,
          packageName: typeof raw.packageName === 'string' ? raw.packageName : undefined,
          sizeBytes: typeof raw.sizeBytes === 'number' ? raw.sizeBytes : undefined,
          sha256: typeof raw.sha256 === 'string' ? raw.sha256 : undefined,
          signingCertSha256:
            typeof raw.signingCertSha256 === 'string' ? raw.signingCertSha256 : undefined,
          downloadUrl: typeof raw.downloadUrl === 'string' ? raw.downloadUrl : undefined,
          releaseNotes: typeof raw.releaseNotes === 'string' ? raw.releaseNotes : undefined,
          forceUpdate: Boolean(raw.forceUpdate),
          notifyUsers: typeof raw.notifyUsers === 'boolean' ? raw.notifyUsers : undefined,
          vercelDeployTriggered: Boolean(raw.vercelDeployTriggered),
          githubReleaseUrl:
            typeof raw.githubReleaseUrl === 'string' ? raw.githubReleaseUrl : undefined,
          errorMessage: typeof raw.errorMessage === 'string' ? raw.errorMessage : undefined,
          steps: Array.isArray(raw.steps) ? (raw.steps as ApkPublishJobRecord['steps']) : [],
          createdByUid: typeof raw.createdByUid === 'string' ? raw.createdByUid : undefined,
          createdByEmail: String(raw.createdByEmail || ADMIN_EMAIL),
          createdAtMs: Math.max(0, Number(raw.createdAtMs) || 0),
          updatedAtMs: Math.max(0, Number(raw.updatedAtMs) || 0),
        };
      });
      onData(items);
    },
    (err) => {
      onError?.(err);
    }
  );
}


