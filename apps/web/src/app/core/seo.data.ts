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
    answer: 'خیر. شرکت‌کنندگان با وارد کردن نام از مرورگر وارد اتاق می‌شوند.',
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
  id?: string,
): Record<string, unknown> {
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    ...(id ? { '@id': id } : {}),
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

export const ONLINE_CLASS_FAQ_ITEMS: readonly FaqItem[] = [
  {
    question: 'شاگردان برای ورود به کلاس باید برنامه نصب کنند؟',
    answer:
      'خیر. شاگردان با لینک کلاس و از مرورگر گوشی یا کامپیوتر وارد می‌شوند؛ نصب برنامه و ساختن حساب لازم نیست.',
  },
  {
    question: 'کلاس آنلاین رایگان چند نفر ظرفیت دارد؟',
    answer:
      'پلن رایگان تا ۱۰ نفر هم‌زمان و هر جلسه تا ۳۰ دقیقه است. برای کلاس‌های بزرگ‌تر یا طولانی‌تر، پلن مصرفی یا پرو را انتخاب کنید.',
  },
  {
    question: 'آیا می‌توانم اسلاید و فایل را به شاگردان نشان دهم؟',
    answer:
      'بله. با اشتراک صفحه، کل صفحهٔ کامپیوتر یا یک پنجرهٔ مشخص را با همهٔ شرکت‌کنندگان به اشتراک می‌گذارید.',
  },
  {
    question: 'برای مدرسه یا آموزشگاه چه پلنی مناسب است؟',
    answer:
      'اگر هر روز کلاس دارید، پلن پرو با هزینهٔ ثابت ماهانه مقرون‌به‌صرفه‌تر است. اگر کلاس‌ها نامنظم‌اند، پلن مصرفی را انتخاب کنید. هر دو را می‌توانید با حساب سازمانی مدیریت کنید.',
  },
  {
    question: 'چطور برای مدرسه کلاس آنلاین راه بیندازیم؟',
    answer:
      'از صفحهٔ «ثبت سازمان» فضای سازمانی مدرسه را بسازید. بعد در پنل سازمان برای هر کلاس یک روم ثابت با نام و ظرفیت مشخص بسازید، معلم‌ها و دانش‌آموزان را گروهی اضافه کنید و لینک ورود هر روم را در گروه همان کلاس بگذارید.',
  },
  {
    question:
      'آیا هر کلاس مدرسه می‌تواند اتاق ثابت و ظرفیت جداگانه داشته باشد؟',
    answer:
      'بله. هر روم در پنل سازمانی لینک ثابت خودش را دارد و حداکثر نفرات آن را در محدودهٔ اشتراک مدرسه خودتان تعیین می‌کنید؛ لازم نیست برای هر جلسه لینک تازه بفرستید.',
  },
  {
    question: 'هزینهٔ کلاس‌های مدرسه چطور پرداخت و پیگیری می‌شود؟',
    answer:
      'پرداخت ریالی و آنلاین از درگاه زیبال انجام می‌شود. در پنل سازمانی کیف‌پول مدرسه را شارژ می‌کنید و مصرف و تراکنش‌ها را یک‌جا می‌بینید؛ کارت ارزی لازم نیست.',
  },
];

export const SCHOOLS_FAQ_ITEMS: readonly FaqItem[] = [
  {
    question: 'روم کیت چیست و برای مدرسه چه کاری انجام می‌دهد؟',
    answer:
      'روم‌کیت یک پلتفرم ایرانی کلاس آنلاین و وبینار در مرورگر است. معلم‌ها کلاس می‌سازند، دانش‌آموزان با لینک وارد می‌شوند و مدیر مدرسه از پنل سازمانی اتاق‌ها، اعضا و کیف‌پول را مدیریت می‌کند.',
  },
  {
    question: 'دانش‌آموزان باید برنامه نصب کنند یا ثبت‌نام کنند؟',
    answer:
      'خیر. دانش‌آموز فقط روی لینک کلاس می‌زند، نامش را می‌نویسد و از مرورگر موبایل یا کامپیوتر وارد می‌شود.',
  },
  {
    question: 'آیا کلاس آنلاین رایگان محدودیت دارد؟',
    answer:
      'بله، پلن رایگان تا ۱۰ نفر هم‌زمان و هر جلسه تا ۳۰ دقیقه است. برای کلاس‌های بزرگ‌تر یا طولانی‌تر، پلن مصرفی یا پرو را انتخاب کنید.',
  },
  {
    question: 'آیا معلم می‌تواند اسلاید و فایل نشان دهد؟',
    answer:
      'بله. با اشتراک صفحه، کل صفحهٔ کامپیوتر یا یک پنجرهٔ مشخص (مثل اسلاید یا PDF) را به همهٔ دانش‌آموزان نشان می‌دهد.',
  },
  {
    question: 'برای مدرسه چه پلنی مناسب است؟',
    answer:
      'اگر هر روز کلاس دارید، پلن پرو با هزینهٔ ثابت ماهانه به‌صرفه‌تر است. اگر کلاس‌ها نامنظم‌اند، پلن مصرفی را انتخاب کنید.',
  },
  {
    question: 'پرداخت چگونه انجام می‌شود؟',
    answer:
      'پرداخت ریالی و آنلاین از درگاه زیبال با کارت‌های بانکی عضو شتاب انجام می‌شود و کارت ارزی لازم نیست.',
  },
];

export const WEBINAR_FAQ_ITEMS: readonly FaqItem[] = [
  {
    question: 'حداکثر چند نفر می‌توانند در وبینار روم‌کیت شرکت کنند؟',
    answer:
      'در پلن پرو تا ۳۰۰ نفر هم‌زمان و در پلن مصرفی بدون سقف ثابت (متناسب با ظرفیت اتاق و اعتبار کیف‌پول). پلن رایگان تا ۱۰ نفر است.',
  },
  {
    question: 'آیا وبینار محدودیت زمانی دارد؟',
    answer:
      'در پلن پرو و مصرفی زمان جلسه نامحدود است. در پلن رایگان هر جلسه حداکثر ۳۰ دقیقه است.',
  },
  {
    question: 'شرکت‌کنندگان برای ورود به وبینار باید ثبت‌نام کنند؟',
    answer:
      'خیر. شرکت‌کننده با لینک و فقط با وارد کردن نام، از مرورگر موبایل یا کامپیوتر وارد می‌شود.',
  },
  {
    question: 'هزینهٔ وبینار در پلن مصرفی چطور حساب می‌شود؟',
    answer:
      'هر نفر به ازای هر دقیقه ۱۰۰ تومان از کیف‌پول پیش‌شارژشده کم می‌شود. مثلاً یک وبینار ۶۰ دقیقه‌ای با ۱۰۰ نفر ۶۰۰٬۰۰۰ تومان هزینه دارد.',
  },
];

export interface FaqCategory {
  title: string;
  items: readonly FaqItem[];
}

export const FULL_FAQ_CATEGORIES: readonly FaqCategory[] = [
  {
    title: 'ورود و امکانات جلسه',
    items: [
      {
        question: '۱. روم‌کیت چیست؟',
        answer:
          'روم‌کیت یک پلتفرم ایرانی ویدیوکنفرانس است که با آن جلسهٔ آنلاین، کلاس مجازی و وبینار را مستقیم در مرورگر برگزار می‌کنید. سرورهای روم‌کیت داخل ایران است و پرداخت ریالی است.',
      },
      {
        question: '۲. برای ورود به جلسه باید برنامه نصب کنم یا ثبت‌نام کنم؟',
        answer:
          'خیر. روی لینک اتاق بزنید، اسم‌تان را بنویسید و وارد شوید. نصب برنامه و ساختن حساب لازم نیست. حساب کاربری فقط برای خرید پلن یا مدیریت حساب سازمانی لازم است.',
      },
      {
        question: '۳. در جلسه چه امکاناتی دارم؟',
        answer:
          'تصویر و صدای زنده، اشتراک کل صفحه یا یک پنجره، و چت متنی داخل اتاق. صفحهٔ اشتراکی خودکار برای همه برجسته نمایش داده می‌شود.',
      },
      {
        question: '۴. از موبایل هم می‌شود وارد جلسه شد؟',
        answer:
          'بله، از مرورگر به‌روز موبایل مثل Chrome در اندروید یا Safari در آیفون، بدون نصب اپ.',
      },
    ],
  },
  {
    title: 'تعرفه‌ها و پرداخت ریالی',
    items: [
      {
        question: '۵. پلن رایگان چه محدودیتی دارد؟',
        answer:
          'کیفیت تصویر ۴۸۰p، تا ۱۰ نفر هم‌زمان و هر جلسه حداکثر ۳۰ دقیقه.',
      },
      {
        question: '۶. پلن پرو چه امکاناتی دارد و قیمتش چقدر است؟',
        answer:
          'پلن پرو ماهانه ۷٬۰۰۰٬۰۰۰ تومان است؛ دوربین تا HD (۷۲۰p)، اشتراک صفحه تا ۱۰۸۰p، حداکثر ۳۰۰ نفر هم‌زمان و زمان جلسهٔ نامحدود دارد.',
      },
      {
        question: '۷. پلن مصرفی چطور حساب می‌شود؟',
        answer:
          'کیف‌پول را پیش‌شارژ می‌کنید و به ازای هر نفر در هر دقیقه ۱۰۰ تومان کم می‌شود. زمان جلسه نامحدود است؛ دوربین HD (۷۲۰p) و اشتراک صفحه تا ۱۰۸۰p. مثلاً جلسهٔ ۶۰ دقیقه‌ای با ۱۰ نفر ۶۰٬۰۰۰ تومان هزینه دارد.',
      },
      {
        question: '۸. پرداخت چطور انجام می‌شود و امن است؟',
        answer:
          'پرداخت آنلاین و ریالی از درگاه زیبال و با همهٔ کارت‌های بانکی عضو شتاب انجام می‌شود. روم‌کیت نماد اعتماد الکترونیکی (اینماد) دارد.',
      },
      {
        question: '۹. پرو به‌صرفه‌تر است یا مصرفی؟',
        answer:
          'هزینهٔ ماهانهٔ پرو برابر ۷۰٬۰۰۰ نفر‌دقیقه در پلن مصرفی است. اگر مجموع «تعداد نفرات × دقیقه» جلسه‌هایتان در ماه از این بیشتر است، پرو به‌صرفه‌تر است. اگر کمتر است، مصرفی.',
      },
    ],
  },
  {
    title: 'حساب سازمانی و مدیریت اتاق‌ها',
    items: [
      {
        question: '۱۰. حساب سازمانی چیست و به چه دردی می‌خورد؟',
        answer:
          'حساب سازمانی یک پنل مدیریت اختصاصی برای شرکت، مدرسه یا آموزشگاه است. در آن روم‌های ثابت می‌سازید، کاربران را اضافه می‌کنید و اشتراک و کیف‌پول سازمان را مدیریت می‌کنید. ساخت حساب از صفحهٔ «ثبت سازمان» انجام می‌شود.',
      },
      {
        question: '۱۱. در پنل سازمانی چه کارهایی می‌توانم انجام دهم؟',
        answer:
          'ساخت روم با نام، شناسهٔ لاتین و ظرفیت مشخص؛ دریافت لینک ورود اختصاصی هر روم؛ افزودن گروهی کاربران (وارد کردن نام‌های کاربری یا از فایل)؛ بررسی درخواست‌های عضویت؛ و شارژ کیف‌پول با زیبال و دیدن تراکنش‌ها و مصرف.',
      },
      {
        question: '۱۲. می‌توانم ظرفیت هر اتاق را جدا تعیین کنم؟',
        answer:
          'بله. موقع ساخت هر روم در پنل سازمانی، حداکثر نفرات آن را در محدودهٔ ظرفیت اشتراک‌تان تعیین می‌کنید.',
      },
    ],
  },
  {
    title: 'کیفیت و پیش‌نیازهای فنی',
    items: [
      {
        question: '۱۳. به چه مرورگری نیاز دارم؟',
        answer:
          'نسخهٔ به‌روز Chrome، Edge، Firefox یا Safari. مرورگر باید به دوربین و میکروفون دسترسی داشته باشد؛ وقتی پیام اجازهٔ دسترسی را دیدید، «Allow» یا «اجازه» را بزنید.',
      },
      {
        question: '۱۴. چقدر اینترنت لازم است؟',
        answer:
          'برای تصویر با کیفیت معمولی، اینترنت پایدار ۴G یا خانگی کافی است. هرچه کیفیت دوربین (۷۲۰p در پلن‌های پولی) و اشتراک صفحه (تا ۱۰۸۰p) و تعداد تصویرهای روشن بیشتر باشد، پهنای باند بیشتری لازم است. اگر اینترنت‌تان ضعیف است، دوربین را خاموش کنید تا صدا پایدار بماند.',
      },
      {
        question: '۱۵. صدا یا تصویرم کار نمی‌کند، چه کنم؟',
        answer:
          '۱) آیکون قفل کنار نوار آدرس مرورگر را بزنید و دسترسی دوربین و میکروفون را روی «اجازه» بگذارید. ۲) برنامه‌های دیگری را که از دوربین استفاده می‌کنند ببندید. ۳) صفحه را یک بار تازه کنید. ۴) سایت را حتماً با https:// باز کنید.',
      },
    ],
  },
];

function faqNode(id: string, items: readonly FaqItem[]) {
  return {
    '@type': 'FAQPage',
    '@id': id,
    mainEntity: items.map((item) => ({
      '@type': 'Question',
      name: item.question,
      acceptedAnswer: { '@type': 'Answer', text: item.answer },
    })),
  };
}

export const ONLINE_CLASS_SCHEMA: Record<string, unknown> = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'WebPage',
      '@id': 'https://roomkit.ir/online-class#webpage',
      url: 'https://roomkit.ir/online-class',
      name: 'کلاس آنلاین و کلاس مجازی بدون نصب، پلتفرم ایرانی | روم‌کیت',
      description:
        'برگزاری کلاس آنلاین برای مدرسه، آموزشگاه و مدرس مستقل با روم‌کیت؛ ورود با یک لینک از موبایل و کامپیوتر، بدون نصب، سرور داخل ایران و پرداخت ریالی.',
      inLanguage: 'fa-IR',
      isPartOf: { '@id': 'https://roomkit.ir/#website' },
      about: { '@id': 'https://roomkit.ir/#software' },
      breadcrumb: {
        '@type': 'BreadcrumbList',
        itemListElement: [
          {
            '@type': 'ListItem',
            position: 1,
            name: 'روم‌کیت',
            item: 'https://roomkit.ir/',
          },
          {
            '@type': 'ListItem',
            position: 2,
            name: 'کلاس آنلاین',
            item: 'https://roomkit.ir/online-class',
          },
        ],
      },
    },
    faqNode('https://roomkit.ir/online-class#faq', ONLINE_CLASS_FAQ_ITEMS),
  ],
};

export const ONLINE_CLASS_SCHOOLS_SCHEMA: Record<string, unknown> = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'WebPage',
      '@id': 'https://roomkit.ir/online-class-schools#webpage',
      url: 'https://roomkit.ir/online-class-schools',
      name: 'کلاس آنلاین مدرسه و کلاس مجازی مدارس، بدون نصب | روم‌کیت',
      description:
        'کلاس مجازی مدرسه و آموزشگاه با روم‌کیت: دانش‌آموز با یک لینک و بدون نصب وارد می‌شود، مدیر برای هر کلاس روم ثابت می‌سازد و هزینه را ریالی با زیبال می‌پردازد. شروع رایگان تا ۱۰ نفر.',
      inLanguage: 'fa-IR',
      isPartOf: { '@id': 'https://roomkit.ir/#website' },
      about: { '@id': 'https://roomkit.ir/#software' },
      publisher: { '@id': 'https://roomkit.ir/#org' },
      breadcrumb: {
        '@type': 'BreadcrumbList',
        itemListElement: [
          {
            '@type': 'ListItem',
            position: 1,
            name: 'روم‌کیت',
            item: 'https://roomkit.ir/',
          },
          {
            '@type': 'ListItem',
            position: 2,
            name: 'کلاس آنلاین',
            item: 'https://roomkit.ir/online-class',
          },
          {
            '@type': 'ListItem',
            position: 3,
            name: 'کلاس آنلاین مدرسه',
            item: 'https://roomkit.ir/online-class-schools',
          },
        ],
      },
    },
    faqNode('https://roomkit.ir/online-class-schools#faq', SCHOOLS_FAQ_ITEMS),
  ],
};

export const WEBINAR_SCHEMA: Record<string, unknown> = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'WebPage',
      '@id': 'https://roomkit.ir/webinar#webpage',
      url: 'https://roomkit.ir/webinar',
      name: 'پلتفرم برگزاری وبینار و رویداد آنلاین ایرانی تا ۳۰۰ نفر | روم‌کیت',
      description:
        'پلتفرم ایرانی برگزاری وبینار و رویداد آنلاین تا ۳۰۰ نفر؛ دوربین تا HD (۷۲۰p) و اشتراک صفحه تا ۱۰۸۰p، بدون محدودیت زمانی، چت، ورود با لینک و بدون نصب، پرداخت ریالی.',
      inLanguage: 'fa-IR',
      isPartOf: { '@id': 'https://roomkit.ir/#website' },
      about: { '@id': 'https://roomkit.ir/#software' },
      breadcrumb: {
        '@type': 'BreadcrumbList',
        itemListElement: [
          {
            '@type': 'ListItem',
            position: 1,
            name: 'روم‌کیت',
            item: 'https://roomkit.ir/',
          },
          {
            '@type': 'ListItem',
            position: 2,
            name: 'وبینار',
            item: 'https://roomkit.ir/webinar',
          },
        ],
      },
    },
    faqNode('https://roomkit.ir/webinar#faq', WEBINAR_FAQ_ITEMS),
  ],
};

export const ALTERNATIVES_FAQ_ITEMS: readonly FaqItem[] = [
  {
    question: 'میت ایرانی چیست؟',
    answer:
      'منظور از «میت ایرانی» سرویس جلسه و کلاس آنلاین است که مثل Google Meet در مرورگر کار می‌کند اما سرورش داخل ایران است و پرداخت ریالی دارد. روم‌کیت چنین سرویسی است: مهمان‌ها با یک لینک و بدون نصب وارد می‌شوند.',
  },
  {
    question: 'جایگزین رایگان گوگل میت وجود دارد؟',
    answer:
      'بله، با محدودیت. پلن رایگان روم‌کیت تا ۱۰ نفر هم‌زمان، هر جلسه تا ۳۰ دقیقه و کیفیت ۴۸۰p است. برای جلسه‌های بلندتر یا بزرگ‌تر، پلن مصرفی (نفری دقیقه‌ای ۱۰۰ تومان) یا پلن پرو (تا ۳۰۰ نفر) لازم است.',
  },
];

export const ALTERNATIVES_SCHEMA: Record<string, unknown> = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'WebPage',
      '@id': 'https://roomkit.ir/alternatives#webpage',
      url: 'https://roomkit.ir/alternatives',
      name: 'میت ایرانی: جایگزین گوگل میت، زوم و اسکای‌روم | روم‌کیت',
      description:
        'مقایسهٔ منصفانهٔ روم‌کیت با Google Meet، Zoom و اسکای‌روم: سرور ایران، ورود بدون نصب، پرداخت ریالی، شروع رایگان تا ۱۰ نفر و پرو تا ۳۰۰ نفر.',
      inLanguage: 'fa-IR',
      isPartOf: { '@id': 'https://roomkit.ir/#website' },
      about: { '@id': 'https://roomkit.ir/#software' },
      dateModified: '2026-12-10',
      breadcrumb: {
        '@type': 'BreadcrumbList',
        itemListElement: [
          {
            '@type': 'ListItem',
            position: 1,
            name: 'روم‌کیت',
            item: 'https://roomkit.ir/',
          },
          {
            '@type': 'ListItem',
            position: 2,
            name: 'مقایسه با رقبا',
            item: 'https://roomkit.ir/alternatives',
          },
        ],
      },
    },
    faqNode('https://roomkit.ir/alternatives#faq', ALTERNATIVES_FAQ_ITEMS),
  ],
};

export const FULL_FAQ_SCHEMA: Record<string, unknown> = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'WebPage',
      '@id': 'https://roomkit.ir/faq#webpage',
      url: 'https://roomkit.ir/faq',
      name: 'سؤالات متداول روم‌کیت',
      inLanguage: 'fa-IR',
      isPartOf: { '@id': 'https://roomkit.ir/#website' },
      breadcrumb: {
        '@type': 'BreadcrumbList',
        itemListElement: [
          {
            '@type': 'ListItem',
            position: 1,
            name: 'روم‌کیت',
            item: 'https://roomkit.ir/',
          },
          {
            '@type': 'ListItem',
            position: 2,
            name: 'سؤالات متداول',
            item: 'https://roomkit.ir/faq',
          },
        ],
      },
    },
    {
      '@type': 'FAQPage',
      '@id': 'https://roomkit.ir/faq#faq',
      mainEntity: FULL_FAQ_CATEGORIES.flatMap((cat) => cat.items).map(
        (item) => ({
          '@type': 'Question',
          name: item.question.replace(/^[۰-۹]+\.\s*/, ''),
          acceptedAnswer: { '@type': 'Answer', text: item.answer },
        }),
      ),
    },
  ],
};

export const CONTACT_SCHEMA: Record<string, unknown> = {
  '@context': 'https://schema.org',
  '@type': 'ContactPage',
  '@id': 'https://roomkit.ir/contact#webpage',
  url: 'https://roomkit.ir/contact',
  name: 'تماس با ما | پشتیبانی و ارتباط با روم‌کیت',
  description:
    'راه‌های ارتباط با تیم پشتیبانی و فروش سازمانی روم‌کیت؛ ایمیل info@roomkit.ir و آدرس دفتر تهران، پاسداران، دشستان دوم، پلاک ۱۰.',
  inLanguage: 'fa-IR',
  isPartOf: { '@id': 'https://roomkit.ir/#website' },
  mainEntity: { '@id': 'https://roomkit.ir/#org' },
  breadcrumb: {
    '@type': 'BreadcrumbList',
    itemListElement: [
      {
        '@type': 'ListItem',
        position: 1,
        name: 'روم‌کیت',
        item: 'https://roomkit.ir/',
      },
      {
        '@type': 'ListItem',
        position: 2,
        name: 'تماس با ما',
        item: 'https://roomkit.ir/contact',
      },
    ],
  },
};

export const PRICING_SOFTWARE_SCHEMA: Record<string, unknown> = {
  '@context': 'https://schema.org',
  '@type': 'SoftwareApplication',
  '@id': 'https://roomkit.ir/#software',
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
      description:
        'دوربین HD (۷۲۰p)، اشتراک صفحه ۱۰۸۰p، تا ۳۰۰ نفر، زمان نامحدود',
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
      description:
        'پیش‌شارژ کیف‌پول، دوربین ۷۲۰p و اشتراک صفحه ۱۰۸۰p، جلسهٔ نامحدود',
      url: 'https://roomkit.ir/pricing',
    },
  ],
};
