/**
 * Name pools for the demo seed (P1). All fictional: first names and family
 * names are common Egyptian ones, recombined at random — no real person is
 * meant. Each carries a Latin spelling (`en`) and its Arabic script (`ar`).
 *
 * Z12 (D-Z12): every seeded and generated person gets **both** names — the
 * English name in `firstName`/`lastName` and the matching Arabic one in
 * `firstNameAr`/`lastNameAr` (a person's two names are the same person, typed,
 * never a translation the app makes; here the seed is the one typing).
 * `arabicNameFor` gives the Arabic spelling of a named account's English name
 * and refuses a name it does not know, so no seeded person lacks one.
 */
import type { Rng } from "./helpers.ts";

export type NamePart = { en: string; ar: string };

export const MALE_FIRST: NamePart[] = [
  { en: "Ahmed", ar: "أحمد" },
  { en: "Mohamed", ar: "محمد" },
  { en: "Mahmoud", ar: "محمود" },
  { en: "Omar", ar: "عمر" },
  { en: "Youssef", ar: "يوسف" },
  { en: "Ali", ar: "علي" },
  { en: "Hassan", ar: "حسن" },
  { en: "Hussein", ar: "حسين" },
  { en: "Khaled", ar: "خالد" },
  { en: "Karim", ar: "كريم" },
  { en: "Tarek", ar: "طارق" },
  { en: "Amr", ar: "عمرو" },
  { en: "Mostafa", ar: "مصطفى" },
  { en: "Ibrahim", ar: "إبراهيم" },
  { en: "Ismail", ar: "إسماعيل" },
  { en: "Adam", ar: "آدم" },
  { en: "Ziad", ar: "زياد" },
  { en: "Seif", ar: "سيف" },
  { en: "Hamza", ar: "حمزة" },
  { en: "Yassin", ar: "ياسين" },
  { en: "Marwan", ar: "مروان" },
  { en: "Mazen", ar: "مازن" },
  { en: "Bassem", ar: "باسم" },
  { en: "Hazem", ar: "حازم" },
  { en: "Fady", ar: "فادي" },
  { en: "Sherif", ar: "شريف" },
  { en: "Walid", ar: "وليد" },
  { en: "Tamer", ar: "تامر" },
];

export const FEMALE_FIRST: NamePart[] = [
  { en: "Fatma", ar: "فاطمة" },
  { en: "Mariam", ar: "مريم" },
  { en: "Salma", ar: "سلمى" },
  { en: "Nour", ar: "نور" },
  { en: "Hana", ar: "هنا" },
  { en: "Jana", ar: "جنى" },
  { en: "Laila", ar: "ليلى" },
  { en: "Farida", ar: "فريدة" },
  { en: "Malak", ar: "ملك" },
  { en: "Habiba", ar: "حبيبة" },
  { en: "Nada", ar: "ندى" },
  { en: "Rawan", ar: "روان" },
  { en: "Yasmin", ar: "ياسمين" },
  { en: "Aya", ar: "آية" },
  { en: "Sara", ar: "سارة" },
  { en: "Mai", ar: "مي" },
  { en: "Dina", ar: "دينا" },
  { en: "Reem", ar: "ريم" },
  { en: "Nouran", ar: "نوران" },
  { en: "Rana", ar: "رنا" },
  { en: "Heba", ar: "هبة" },
  { en: "Menna", ar: "منة" },
  { en: "Lina", ar: "لينا" },
  { en: "Tala", ar: "تالا" },
  { en: "Shahd", ar: "شهد" },
  { en: "Amira", ar: "أميرة" },
];

export const FAMILY: NamePart[] = [
  { en: "Hassan", ar: "حسن" },
  { en: "Ibrahim", ar: "إبراهيم" },
  { en: "Mansour", ar: "منصور" },
  { en: "Abdelrahman", ar: "عبد الرحمن" },
  { en: "El-Sayed", ar: "السيد" },
  { en: "Fathy", ar: "فتحي" },
  { en: "Samir", ar: "سمير" },
  { en: "Nabil", ar: "نبيل" },
  { en: "Gaber", ar: "جابر" },
  { en: "Adel", ar: "عادل" },
  { en: "Talaat", ar: "طلعت" },
  { en: "Wagdy", ar: "وجدي" },
  { en: "Reda", ar: "رضا" },
  { en: "Ashour", ar: "عاشور" },
  { en: "Farouk", ar: "فاروق" },
  { en: "Salah", ar: "صلاح" },
  { en: "Zaki", ar: "زكي" },
  { en: "Hegazy", ar: "حجازي" },
  { en: "Soliman", ar: "سليمان" },
  { en: "Kamel", ar: "كامل" },
  { en: "Shaker", ar: "شاكر" },
  { en: "Moussa", ar: "موسى" },
  { en: "Radwan", ar: "رضوان" },
  { en: "Helmy", ar: "حلمي" },
  { en: "Badawy", ar: "بدوي" },
  { en: "Ragab", ar: "رجب" },
  { en: "Lotfy", ar: "لطفي" },
  { en: "Sabry", ar: "صبري" },
  { en: "Fouad", ar: "فؤاد" },
  { en: "Yousry", ar: "يسري" },
  { en: "Naguib", ar: "نجيب" },
  { en: "Awad", ar: "عوض" },
  { en: "Morsy", ar: "مرسي" },
  { en: "Khalil", ar: "خليل" },
  { en: "Hamdy", ar: "حمدي" },
  { en: "Eissa", ar: "عيسى" },
  { en: "Shehata", ar: "شحاتة" },
  { en: "Metwally", ar: "متولي" },
  { en: "Osman", ar: "عثمان" },
  { en: "Saad", ar: "سعد" },
  { en: "Taha", ar: "طه" },
  { en: "Darwish", ar: "درويش" },
  { en: "Fahmy", ar: "فهمي" },
  { en: "Shawky", ar: "شوقي" },
  { en: "Mekky", ar: "مكي" },
  { en: "Amer", ar: "عامر" },
  { en: "Younes", ar: "يونس" },
  { en: "Bakr", ar: "بكر" },
  { en: "Rizk", ar: "رزق" },
];

/** Names used by the named demo accounts (plan.ts) that the pools above do not carry. */
const EXTRA_NAMES: NamePart[] = [
  { en: "Abdelaziz", ar: "عبد العزيز" },
  { en: "Abdelhamid", ar: "عبد الحميد" },
  { en: "Abouzeid", ar: "أبو زيد" },
  { en: "Adly", ar: "عدلي" },
  { en: "Ashraf", ar: "أشرف" },
  { en: "Ehab", ar: "إيهاب" },
  { en: "Elshamy", ar: "الشامي" },
  { en: "Ezzat", ar: "عزت" },
  { en: "Fawzy", ar: "فوزي" },
  { en: "Fekry", ar: "فكري" },
  { en: "Gerges", ar: "جرجس" },
  { en: "Hala", ar: "هالة" },
  { en: "Hanan", ar: "حنان" },
  { en: "Hesham", ar: "هشام" },
  { en: "Hisham", ar: "هشام" },
  { en: "Hoda", ar: "هدى" },
  { en: "Kamal", ar: "كمال" },
  { en: "Mahran", ar: "مهران" },
  { en: "Mervat", ar: "ميرفت" },
  { en: "Mina", ar: "مينا" },
  { en: "Mona", ar: "منى" },
  { en: "Nadia", ar: "نادية" },
  { en: "Noha", ar: "نهى" },
  { en: "Nourhan", ar: "نورهان" },
  { en: "Rami", ar: "رامي" },
  { en: "Rania", ar: "رانيا" },
  { en: "Rasha", ar: "رشا" },
  { en: "Samar", ar: "سمر" },
  { en: "Sameh", ar: "سامح" },
  { en: "Sherine", ar: "شيرين" },
  { en: "Wael", ar: "وائل" },
  { en: "Wahba", ar: "وهبة" },
  { en: "Yara", ar: "يارا" },
  { en: "Yasser", ar: "ياسر" },
];

const ARABIC_BY_ENGLISH = new Map<string, string>(
  [...MALE_FIRST, ...FEMALE_FIRST, ...FAMILY, ...EXTRA_NAMES].map((part) => [part.en, part.ar]),
);

/**
 * The Arabic spelling of a seeded English name part. A name the seed does not
 * know is refused (the seed stops) rather than stored without its Arabic pair.
 */
export function arabicNameFor(english: string): string {
  const arabic = ARABIC_BY_ENGLISH.get(english);
  if (!arabic) throw new Error(`seed: no Arabic spelling for "${english}" — add it to prisma/seed-data/names.ts (Z12)`);
  return arabic;
}

/** Both names of a named seed person, from its English first and last name. */
export function bilingualName(first: string, last: string) {
  return { firstName: first, lastName: last, firstNameAr: arabicNameFor(first), lastNameAr: arabicNameFor(last) };
}

export type GeneratedPerson = {
  /** English (Latin) — Z12: always; the Arabic pair rides beside it. */
  firstName: string;
  lastName: string;
  firstNameAr: string;
  lastNameAr: string;
  /** Latin slug used to build a unique, readable example.com address. */
  slug: string;
  female: boolean;
};

/**
 * One unique person per call (unique on the English "first last" within
 * `taken`), with the matching Arabic name (Z12). Before Z12 every tenth
 * student was written in Arabic script *instead*; now every person has both.
 */
export function generatePerson(
  rng: Rng,
  taken: Set<string>,
  options: { female?: boolean } = {},
): GeneratedPerson {
  for (;;) {
    const female = options.female ?? rng.chance(0.5);
    const first = rng.pick(female ? FEMALE_FIRST : MALE_FIRST);
    const family = rng.pick(FAMILY);
    const key = `${first.en} ${family.en}`;
    if (taken.has(key)) continue;
    taken.add(key);
    return {
      firstName: first.en,
      lastName: family.en,
      firstNameAr: first.ar,
      lastNameAr: family.ar,
      slug: `${first.en}.${family.en}`.toLowerCase().replace(/[^a-z.]/g, ""),
      female,
    };
  }
}

/**
 * A parent's first name — the parent shares the child's family name. Never the
 * child's own first name (`avoid`), which would read as a data-entry slip.
 */
export function parentFirstName(
  rng: Rng,
  avoid?: string,
): { name: string; nameAr: string; female: boolean } {
  for (;;) {
    const female = rng.chance(0.5);
    const first = rng.pick(female ? FEMALE_FIRST : MALE_FIRST);
    if (first.en !== avoid) return { name: first.en, nameAr: first.ar, female };
  }
}
