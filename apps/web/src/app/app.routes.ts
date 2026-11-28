import { Route } from '@angular/router';
import {
  ALTERNATIVES_SCHEMA,
  CONTACT_SCHEMA,
  FULL_FAQ_SCHEMA,
  LANDING_FAQ_ITEMS,
  ONLINE_CLASS_SCHEMA,
  PRICING_FAQ_ITEMS,
  PRICING_SOFTWARE_SCHEMA,
  WEBINAR_SCHEMA,
  faqPageSchema,
} from './core/seo.data';
import { RouteSeoData } from './core/seo.service';

const seo = (data: RouteSeoData) => ({ seo: data });

export const appRoutes: Route[] = [
  {
    path: '',
    data: seo({
      title: 'روم‌کیت | ویدیوکنفرانس و جلسه آنلاین ایرانی، بدون نصب',
      description:
        'روم‌کیت پلتفرم ایرانی ویدیوکنفرانس برای جلسهٔ آنلاین، وبینار و کلاس مجازی است؛ بدون نصب برنامه، مستقیم در مرورگر. پلن رایگان تا ۱۰ نفر.',
      robots: 'index, follow',
      jsonLd: faqPageSchema(LANDING_FAQ_ITEMS),
    }),
    loadComponent: () =>
      import('./features/landing/landing').then((m) => m.Landing),
  },
  {
    path: 'join',
    data: seo({
      title: 'ورود به اتاق جلسهٔ آنلاین | روم‌کیت',
      description:
        'نام خود و اتاق را وارد کنید و بدون ثبت‌نام و نصب برنامه وارد جلسهٔ ویدیویی شوید.',
      robots: 'index, follow',
    }),
    loadComponent: () => import('./features/lobby/lobby').then((m) => m.Lobby),
  },
  {
    path: 'pricing',
    data: seo({
      title: 'تعرفهٔ روم‌کیت | قیمت ویدیوکنفرانس، وبینار و کلاس آنلاین',
      description:
        'پلن رایگان تا ۱۰ نفر و ۳۰ دقیقه، پلن پرو ماهانه ۷ میلیون تومان تا ۳۰۰ نفر با کیفیت FHD، و پلن مصرفی نفری دقیقه‌ای ۱۰۰ تومان. مقایسه و خرید آنلاین.',
      robots: 'index, follow',
      jsonLd: [PRICING_SOFTWARE_SCHEMA, faqPageSchema(PRICING_FAQ_ITEMS)],
    }),
    loadComponent: () =>
      import('./features/pricing/pricing').then((m) => m.Pricing),
  },
  {
    path: 'online-class',
    data: seo({
      title: 'کلاس آنلاین و آموزش مجازی ایرانی بدون نصب | روم‌کیت',
      ogTitle: 'پلتفرم کلاس آنلاین ایرانی | روم‌کیت',
      description:
        'برگزاری کلاس آنلاین برای مدرسه، آموزشگاه و مدرس مستقل با روم‌کیت؛ ورود دانش‌آموز با یک لینک از موبایل و کامپیوتر، بدون نصب، سرور داخل ایران و پرداخت ریالی.',
      robots: 'index, follow',
      jsonLd: ONLINE_CLASS_SCHEMA,
    }),
    loadComponent: () =>
      import('./features/online-class/online-class').then((m) => m.OnlineClass),
  },
  {
    path: 'webinar',
    data: seo({
      title: 'برگزاری وبینار آنلاین تا ۳۰۰ نفر با کیفیت FHD | روم‌کیت',
      ogTitle: 'پلتفرم برگزاری وبینار ایرانی | روم‌کیت',
      description:
        'پلتفرم ایرانی برگزاری وبینار و رویداد آنلاین تا ۳۰۰ نفر؛ کیفیت تا FHD، بدون محدودیت زمانی، اشتراک صفحه و چت، ورود شرکت‌کنندگان با لینک و بدون نصب، پرداخت ریالی.',
      robots: 'index, follow',
      jsonLd: WEBINAR_SCHEMA,
    }),
    loadComponent: () =>
      import('./features/webinar/webinar').then((m) => m.Webinar),
  },
  {
    path: 'alternatives',
    data: seo({
      title: 'جایگزین ایرانی گوگل میت، زوم و اسکای‌روم | مقایسهٔ روم‌کیت',
      ogTitle: 'جایگزین ایرانی گوگل میت و زوم | روم‌کیت',
      description:
        'مقایسهٔ منصفانهٔ روم‌کیت با Google Meet، Zoom و اسکای‌روم: دسترسی بدون فیلترشکن در ایران، ورود بدون نصب، پرداخت ریالی، ظرفیت تا ۳۰۰ نفر و تعرفهٔ رایگان، مصرفی و پرو.',
      robots: 'index, follow',
      jsonLd: ALTERNATIVES_SCHEMA,
    }),
    loadComponent: () =>
      import('./features/alternatives/alternatives').then(
        (m) => m.Alternatives,
      ),
  },
  {
    path: 'faq',
    data: seo({
      title: 'سؤالات متداول روم‌کیت | ورود، تعرفه، حساب سازمانی و پیش‌نیازها',
      description:
        'پاسخ سؤالات رایج دربارهٔ روم‌کیت: ورود بدون نصب، امکانات جلسه، تعرفهٔ رایگان، مصرفی و پرو، پرداخت ریالی زیبال، حساب سازمانی و پیش‌نیازهای فنی.',
      robots: 'index, follow',
      jsonLd: FULL_FAQ_SCHEMA,
    }),
    loadComponent: () => import('./features/faq/faq').then((m) => m.Faq),
  },
  {
    path: 'contact',
    data: seo({
      title: 'تماس با ما | پشتیبانی و ارتباط با روم‌کیت',
      description:
        'راه‌های ارتباط با تیم پشتیبانی و فروش سازمانی روم‌کیت؛ ایمیل info@roomkit.ir و آدرس دفتر تهران، پاسداران، دشستان دوم، پلاک ۱۰.',
      robots: 'index, follow',
      jsonLd: CONTACT_SCHEMA,
    }),
    loadComponent: () =>
      import('./features/contact/contact').then((m) => m.Contact),
  },
  {
    path: 'checkout/:plan',
    data: seo({
      title: 'تکمیل سفارش | روم‌کیت',
      robots: 'noindex, nofollow',
    }),
    loadComponent: () =>
      import('./features/pricing/checkout').then((m) => m.Checkout),
  },
  {
    path: 'tenant/register',
    data: seo({
      title: 'ویدیوکنفرانس سازمانی | ثبت سازمان در روم‌کیت',
      description:
        'برای شرکت یا مؤسسهٔ خود فضای اختصاصی جلسات آنلاین بسازید: اتاق‌های سازمانی، مدیریت کاربران و پرداخت ریالی.',
      robots: 'index, follow',
    }),
    loadComponent: () =>
      import('./features/tenant-signup/tenant-signup').then(
        (m) => m.TenantSignup,
      ),
  },
  {
    path: 'login',
    data: {
      mode: 'login',
      ...seo({
        title: 'ورود | روم‌کیت',
        robots: 'noindex, follow',
      }),
    },
    loadComponent: () =>
      import('./features/auth/auth-page').then((m) => m.AuthPage),
  },
  {
    path: 'register',
    data: {
      mode: 'register',
      ...seo({
        title: 'ثبت‌نام | روم‌کیت',
        robots: 'noindex, follow',
      }),
    },
    loadComponent: () =>
      import('./features/auth/auth-page').then((m) => m.AuthPage),
  },
  {
    path: 'profile',
    data: seo({
      title: 'حساب کاربری | روم‌کیت',
      robots: 'noindex, nofollow',
    }),
    loadComponent: () =>
      import('./features/profile/profile').then((m) => m.Profile),
  },
  {
    path: 't/:tenantKey/:room/call',
    data: seo({
      title: 'اتاق جلسهٔ سازمانی | روم‌کیت',
      robots: 'noindex, nofollow',
    }),
    loadComponent: () => import('./features/room/room').then((m) => m.Room),
  },
  {
    path: 't/:tenantKey/:room',
    data: seo({
      title: 'ورود به اتاق سازمانی | روم‌کیت',
      robots: 'noindex, nofollow',
    }),
    loadComponent: () =>
      import('./features/tenant-room-entry/tenant-room-entry').then(
        (m) => m.TenantRoomEntry,
      ),
  },
  {
    path: 'admin',
    data: seo({
      title: 'مدیریت | روم‌کیت',
      robots: 'noindex, nofollow',
    }),
    loadComponent: () =>
      import('./features/admin/admin-page').then((m) => m.AdminPage),
  },
  {
    path: 'room/:room',
    data: seo({
      title: 'اتاق جلسه | روم‌کیت',
      robots: 'noindex, nofollow',
    }),
    loadComponent: () => import('./features/room/room').then((m) => m.Room),
  },
  {
    path: '**',
    data: seo({
      title: 'صفحه پیدا نشد | روم‌کیت',
      robots: 'noindex, nofollow',
    }),
    loadComponent: () =>
      import('./features/not-found/not-found').then((m) => m.NotFound),
  },
];
