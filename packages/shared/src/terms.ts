// Keep each published edition in version control. A new edition also requires
// a migration allowing its version in the terms_acceptances insert policy.
export const TERMS_VERSION = '2027-01-01';
export const TERMS_URL = 'https://www.inninglink.com/terms';
export const TERMS_CONFIRMATION =
  'I am at least 13 years old and agree to the InningLink Terms of Use. If I am a minor, my parent or legal guardian has reviewed and agreed to these terms with me.';

export const TERMS_SECTIONS = [
  {
    heading: 'Your agreement',
    paragraphs: [
      'First to Third Labs LLC operates InningLink. These terms cover our website and mobile app. When you accept, you agree to follow these terms. If you act for a team, school or league, you must have authority to act for it. If you disagree, sign out and do not use the signed-in service.',
      'Accounts are for people age 13 or older. If you are a minor, review these terms with a parent or legal guardian and get their agreement before using InningLink. Children under 13 may not use InningLink directly. Only authorized adults may enter records about them.',
    ],
  },
  {
    heading: 'Your account and team records',
    paragraphs: [
      'Use your own account, keep sign-in links and passwords private and report unauthorized access promptly. Use only the teams, information and features you have permission to access. Do not impersonate others, bypass access controls, disrupt the service or post unlawful, abusive or misleading content.',
      'You are responsible for the accuracy and completeness of records you enter, import, correct, approve or publish. Obtain required permissions before sharing information, photos, videos, messages or documents, especially about minors. Correct errors promptly and report disputed records to the team or league.',
    ],
  },
  {
    heading: 'Pitch counts and player participation',
    paragraphs: [
      'Teams should designate who records each game, verifies totals and resolves discrepancies. Check that each pitch is assigned to the right player and game. Follow the rules of the competition for recording and correcting counts.',
      'Coaches, managers and team officials remain responsible for decisions about whether a player starts, continues or returns to pitching. Verify the official count before and during play and after each outing. Check pitching across teams and events, pitch limits, required rest, eligibility rules and individual restrictions. If records disagree or a count is uncertain, pause the pitching decision and resolve it with the designated recorder or governing organization.',
      'InningLink uses the records and settings available to it. Missed or duplicated pitches, incorrect assignments, incomplete imports, unsynced changes, games recorded elsewhere and outdated rules can change totals and estimates. An “Available” label, remaining pitch estimate or absent warning cannot establish eligibility or safety. InningLink does not provide medical advice or clearance. Never rely solely on InningLink for participation decisions.',
    ],
  },
  {
    heading: 'Content, privacy and optional AI tools',
    paragraphs: [
      'You retain your rights to your content. You authorize us and our service providers to store, process, display and transmit it as needed to operate InningLink, including sharing according to team roles, publication settings and your instructions. Public or shared information can be copied by others. Our Privacy Policy explains data handling, retention and how to request correction or deletion.',
      'AI tools are optional. Review each request and the named providers before sharing. Only submit information you have permission to disclose. Keep medical and other sensitive details out of prompts and notes. AI results can be inaccurate. Check them independently before use. Accepting these terms does not consent to a particular AI transfer.',
    ],
  },
  {
    heading: 'Using the service',
    paragraphs: [
      'We give you limited, personal permission to use InningLink for its intended purposes while you follow these terms. We retain our rights to the software and branding. We may restrict access to protect users, investigate misuse or respond to violations of these terms. You may stop using the service at any time.',
      'Availability, synchronization and accuracy can vary. Keep independent copies of important records. To the extent permitted by law, we provide the service as available without guarantees of uninterrupted access or error-free results.',
    ],
  },
  {
    heading: 'Responsibility for errors and decisions',
    paragraphs: [
      'To the extent permitted by applicable law, First to Third Labs LLC disclaims liability for injury, loss, penalties or other consequences to the extent caused by inaccurate, incomplete or delayed information supplied by users or third parties, failure to verify official counts or applicable rules, or participation decisions made by coaches, teams or other decision-makers.',
      'Nothing in these terms limits a duty, right or liability that applicable law does not allow the parties to exclude or limit.',
    ],
  },
  {
    heading: 'Updates and questions',
    paragraphs: [
      'We will present new versions for acceptance before continued use of signed-in features. We record your account ID, the version, time and platform when you accept. Contact First to Third Labs LLC at chance@inninglink.com with questions, to report a problem or to request help with your account.',
    ],
  },
] as const;
