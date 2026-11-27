export interface FaqItem {
  question: string;
  answer: string;
}

export const LANDING_FAQ_ITEMS: readonly FaqItem[] = [
  {
    question: 'روم‌کیت چیست؟',
    answer:
      'روم‌کیت پلتفرم ایرانی ویدیوکنفرانس است که با آن جلسهٔ آنلاین، وبینار و کلاس مجازی را مستقیم در مرورگر برگزار می‌کنید.',
  },
  {
    question: 'برای ورود به جلسه باید برنامه نصب کنم یا ثبت‌نام کنم؟',
    answer:
      'خیر. شرکت‌کنندگان با وارد کردن نام از مرورگر وارد اتاق می‌شوند.',
  },
  {
    question: 'از موبایل هم می‌شود استفاده کرد؟',
    answer: 'بله، از مرورگر موبایل (Chrome / Safari) بدون نصب اپلیکیشن.',
  },
  {
    question: 'آیا اشتراک صفحه و چت دارد؟',
    answer:
      'بله؛ اشتراک کل صفحه یا یک پنجره و چت متنی داخل هر اتاق در دسترس است.',
  },
];

export const PRICING_FAQ_ITEMS: readonly FaqItem[] = [
  {
    question: 'پلن رایگان چه محدودیتی دارد؟',
    answer: 'کیفیت ۴۸۰p، تا ۱۰ نفر هم‌زمان و هر جلسه تا ۳۰ دقیقه.',
  },
  {
    question: 'پلن مصرفی چطور حساب می‌شود؟',
    answer:
      'کیف‌پول را پیش‌شارژ می‌کنید و به ازای هر نفر در هر دقیقه ۱۰۰ تومان کسر می‌شود.',
  },
  {
    question: 'پرداخت چطور انجام می‌شود؟',
    answer:
      'پرداخت آنلاین ریالی از درگاه زیبال با همهٔ کارت‌های بانکی عضو شتاب انجام می‌شود.',
  },
  {
    question: 'آیا امکان حساب سازمانی وجود دارد؟',
    answer:
      'بله؛ از صفحهٔ «ثبت سازمان» فضای اختصاصی سازمان خود را بسازید و کاربران و اتاق‌ها را مدیریت کنید.',
  },
];

export function faqPageSchema(
  items: readonly FaqItem[],
): Record<string, unknown> {
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: items.map((item) => ({
      '@type': 'Question',
      name: item.question,
      acceptedAnswer: {
        '@type': 'Answer',
        text: item.answer,
      },
    })),
  };
}

export const PRICING_SOFTWARE_SCHEMA: Record<string, unknown> = {
  '@context': 'https://schema.org',
  '@type': 'SoftwareApplication',
  name: 'روم‌کیت',
  applicationCategory: 'BusinessApplication',
  applicationSubCategory: 'Video conferencing',
  operatingSystem: 'Web',
  inLanguage: 'fa-IR',
  url: 'https://roomkit.ir/',
  publisher: { '@id': 'https://roomkit.ir/#org' },
  offers: [
    {
      '@type': 'Offer',
      name: 'رایگان',
      price: '0',
      priceCurrency: 'IRR',
      description: 'کیفیت ۴۸۰p، تا ۱۰ نفر، هر جلسه تا ۳۰ دقیقه',
      url: 'https://roomkit.ir/pricing',
    },
    {
      '@type': 'Offer',
      name: 'پرو',
      price: '70000000',
      priceCurrency: 'IRR',
      priceSpecification: {
        '@type': 'UnitPriceSpecification',
        price: '70000000',
        priceCurrency: 'IRR',
        billingDuration: 'P1M',
        unitText: 'ماهانه',
      },
      description: 'کیفیت تا FHD، تا ۳۰۰ نفر، زمان نامحدود',
      url: 'https://roomkit.ir/pricing',
    },
    {
      '@type': 'Offer',
      name: 'مصرفی',
      price: '1000',
      priceCurrency: 'IRR',
      priceSpecification: {
        '@type': 'UnitPriceSpecification',
        price: '1000',
        priceCurrency: 'IRR',
        unitText: 'هر نفر در هر دقیقه',
      },
      description: 'پیش‌شارژ کیف‌پول، کیفیت تا FHD، جلسهٔ نامحدود',
      url: 'https://roomkit.ir/pricing',
    },
  ],
};
