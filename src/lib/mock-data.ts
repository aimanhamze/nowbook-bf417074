import type { Lang } from "./translations";
import type { SocialLinks } from "./socialLinks";

export interface Service {
  id: string;
  name: Record<Lang, string>;
  duration: number;
  price: number;
  service_type?: 'private' | 'group';
  max_capacity?: number;
  scheduled_time?: string | null; // HH:MM — fixed time for group classes
  latest_start_time?: string | null; // HH:MM — customer cannot book after this time
  customer_notes_enabled?: boolean; // provider opted to collect a note before booking
  customer_notes_placeholder?: string | null; // guidance text shown in the customer's notes field
  image_url?: string | null; // optional illustrative image; null = show the default icon
  description?: string | null; // optional provider text about the service; null = show nothing
}

export interface Provider {
  id: string;
  // Owner's auth user id (provider_profiles.user_id). Branches of one owner
  // share it; the provider page uses it to list "Other branches".
  ownerId: string;
  // Short link (provider_profiles.slug): ehjezly.co.il/{slug}. null/absent =
  // none. Only lib/providerPublicUrl turns it into a link.
  slug?: string | null;
  name: Record<Lang, string>;
  category: string;
  rating: number;
  reviewCount: number;
  image: string;
  coverImage: string;
  address: Record<Lang, string>;
  about: Record<Lang, string>;
  services: Service[];
  minLeadTimeMinutes: number;
  bookingWindowDays: number;
  socialLinks?: SocialLinks | null;
  requiresBookingApproval: boolean;
  showPrices: boolean;
  cancellationNoticeHours: number;
  phone: string | null;
  // Multi-staff (Phase 4): when true, the booking flow inserts a "choose staff
  // member" step for private services. False for every provider by default.
  staffEnabled: boolean;
  // Provider opted in to customer self-reschedule (Bookings page). Enforced in
  // the DB by trg_enforce_customer_reschedule, not only by this flag.
  allowCustomerReschedule: boolean;
  // Provider opted in to the customer waiting list (waitlist_enabled, default
  // false). Every waiting-list affordance is gated on it: false = zero change.
  waitlistEnabled: boolean;
}

export const categories = [
  { id: "barber", icon: "✂️" },
  { id: "salon", icon: "💇" },
  { id: "nails", icon: "💅" },
  { id: "brows", icon: "👁️" },
  { id: "spa", icon: "🧖" },
  { id: "skincare", icon: "✨" },
  { id: "makeup", icon: "💄" },
  { id: "orthopedic", icon: "🦴" },
  { id: "dentist", icon: "🦷" },
  { id: "eye_doctor", icon: "👁️‍🗨️" },
  { id: "dermatologist", icon: "🩺" },
  { id: "aesthetic_medicine", icon: "💉" },
  { id: "physiotherapy", icon: "💪" },
  { id: "pediatrician", icon: "👶" },
  { id: "gym", icon: "🏋️" },
  { id: "fitness_studio", icon: "🤸" },
  { id: "counseling", icon: "💬" },
  { id: "piercing", icon: "💎" },
  { id: "therapy", icon: "💗" },
  { id: "academy", icon: "🎓" },
] as const;

export const beautyCategories = ["barber", "salon", "nails", "brows", "spa", "skincare", "makeup", "piercing"] as const;
export const healthCategories = ["orthopedic", "dentist", "eye_doctor", "dermatologist", "aesthetic_medicine", "physiotherapy", "pediatrician"] as const;
export const fitnessCategories = ["gym", "fitness_studio"] as const;
/** Course-based providers: their own Home section and Explore group. */
export const learningCategories = ["academy"] as const;

export const categoryNames: Record<string, Record<Lang, string>> = {
  barber: { he: "ספר", ar: "حلاق", en: "Barber" },
  salon: { he: "מספרה", ar: "صالون شعر", en: "Hair Salon" },
  nails: { he: "ציפורניים", ar: "أظافر", en: "Nails" },
  brows: { he: "גבות וריסים", ar: "حواجب ورموش", en: "Brows & Lashes" },
  spa: { he: "ספא ועיסוי", ar: "سبا ومساج", en: "Spa & Massage" },
  skincare: { he: "טיפוח עור", ar: "العناية بالبشرة", en: "Skincare" },
  makeup: { he: "איפור", ar: "مكياج", en: "Makeup" },
  orthopedic: { he: "אורתופדיה", ar: "جراحة العظام", en: "Orthopedics" },
  dentist: { he: "רופא שיניים", ar: "طبيب أسنان", en: "Dentist" },
  eye_doctor: { he: "רופא עיניים", ar: "طبيب عيون", en: "Eye Doctor" },
  dermatologist: { he: "רופא עור", ar: "طبيب جلدية", en: "Dermatologist" },
  aesthetic_medicine: { he: "רפואה אסתטית", ar: "طب تجميلي", en: "Aesthetic Medicine" },
  physiotherapy: { he: "פיזיותרפיה", ar: "علاج طبيعي", en: "Physiotherapy" },
  pediatrician: { he: "רופא ילדים", ar: "طبيب أطفال", en: "Pediatrician" },
  gym: { he: "סטודיו אימונים", ar: "صالة رياضية", en: "Gym & Fitness" },
  fitness_studio: { he: "סטודיו כושר", ar: "استوديو لياقة", en: "Fitness Studio" },
  counseling: { he: "ייעוץ והדרכות", ar: "استشارات وإرشاد", en: "Counseling & Guidance" },
  piercing: { he: "פירסינג", ar: "بيرسنغ", en: "Piercing" },
  therapy: { he: "טיפול רגשי", ar: "علاج نفسي", en: "Therapy" },
  academy: { he: "אקדמיה וקורסים", ar: "أكاديمية ودورات", en: "Academy & Courses" },
};
