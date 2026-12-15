import { Route } from '@angular/router';
import {
  ALTERNATIVES_SCHEMA,
  CONTACT_SCHEMA,
  FULL_FAQ_SCHEMA,
  LANDING_FAQ_ITEMS,
  ONLINE_CLASS_SCHEMA,
  ONLINE_CLASS_SCHOOLS_SCHEMA,
  PRICING_FAQ_ITEMS,
  PRICING_SOFTWARE_SCHEMA,
  WEBINAR_SCHEMA,
  faqPageSchema,
} from './core/seo.data';
import { RouteSeoData } from './core/seo.service';
import { websiteOnlyGuard } from './core/app-mode';

const seo = (data: RouteSeoData) => ({ seo: data });

export const appRoutes: Route[] = [
  {
    path: '',
    canActivate: [websiteOnlyGuard],
    data: seo({
      title: 'روم‌کیت | ویدیوکنفرانس و کلاس آنلاین ایرانی بدون نصب',
      description:
        'جلسهٔ آنلاین، کلاس مجازی و وبینار تا ۳۰۰ نفر روی سرور ایران و مستقیم در مرورگر. بدون نصب برنامه؛ شروع رایگان و پلن مصرفی دقیقه‌ای ۱۰۰ تومان.',
      robots: 'index, follow',
      jsonLd: faqPageSchema(LANDING_FAQ_ITEMS),
    }),
    loadComponent: () =>
      import('./features/landing/landing').then((m) => m.Landing),
  },
  {
    path: 'join',
    data: seo({
      title: 'ورود سریع به اتاق جلسه آنلاین | روم‌کیت',
      description:
        'با وارد کردن نام اتاق، بدون نصب نرم‌افزار و مستقیم از مرورگر وارد جلسهٔ آنلاین یا کلاس مجازی در روم‌کیت شوید.',
      robots: 'index, follow',
    }),
    loadComponent: () => import('./features/lobby/lobby').then((m) => m.Lobby),
  },
  {
    path: 'pricing',
    canActivate: [websiteOnlyGuard],
    data: seo({
      title: 'تعرفه ویدیوکنفرانس، کلاس آنلاین و وبینار | روم‌کیت',
      description:
        'تعرفهٔ شفاف روم‌کیت: پلن رایگان تا ۱۰ نفر، پلن مصرفی نفری دقیقه‌ای ۱۰۰ تومان و پلن پرو تا ۳۰۰ نفر با پرداخت ریالی زیبال.',
      robots: 'index, follow',
      jsonLd: [PRICING_SOFTWARE_SCHEMA, faqPageSchema(PRICING_FAQ_ITEMS)],
    }),
    loadComponent: () =>
      import('./features/pricing/pricing').then((m) => m.Pricing),
  },
  {
    path: 'online-class',
    canActivate: [websiteOnlyGuard],
    data: seo({
      title: 'کلاس آنلاین و کلاس مجازی بدون نصب، پلتفرم ایرانی | روم‌کیت',
      ogTitle: 'پلتفرم کلاس آنلاین ایرانی | روم‌کیت',
      description:
        'کلاس مجازی را در چند ثانیه بسازید؛ شاگردان با یک لینک و بدون نصب از مرورگر موبایل یا کامپیوتر وارد می‌شوند. سرور ایران، اشتراک صفحه، چت؛ شروع رایگان تا ۱۰ نفر.',
      robots: 'index, follow',
      jsonLd: ONLINE_CLASS_SCHEMA,
    }),
    loadComponent: () =>
      import('./features/online-class/online-class').then((m) => m.OnlineClass),
  },
  {
    path: 'online-class-schools',
    canActivate: [websiteOnlyGuard],
    data: seo({
      title: 'کلاس آنلاین مدرسه و کلاس مجازی مدارس، بدون نصب | روم‌کیت',
      ogTitle: 'کلاس آنلاین برای مدرسه و آموزشگاه | روم‌کیت',
      description:
        'کلاس مجازی مدرسه و آموزشگاه با روم‌کیت: دانش‌آموز با یک لینک و بدون نصب وارد می‌شود، مدیر برای هر کلاس روم ثابت می‌سازد و هزینه را ریالی با زیبال می‌پردازد. شروع رایگان تا ۱۰ نفر.',
      robots: 'index, follow',
      jsonLd: ONLINE_CLASS_SCHOOLS_SCHEMA,
    }),
    loadComponent: () =>
      import('./features/online-class-schools/online-class-schools').then(
        (m) => m.OnlineClassSchools,
      ),
  },
  {
    path: 'webinar',
    canActivate: [websiteOnlyGuard],
    data: seo({
      title:
        'برگزاری وبینار آنلاین تا ۳۰۰ نفر با دوربین HD و اشتراک صفحه ۱۰۸۰p | روم‌کیت',
      ogTitle: 'پلتفرم برگزاری وبینار ایرانی | روم‌کیت',
      description:
        'پلتفرم ایرانی برگزاری وبینار و رویداد آنلاین تا ۳۰۰ نفر؛ دوربین تا HD (۷۲۰p) و اشتراک صفحه تا ۱۰۸۰p، بدون محدودیت زمانی، چت، ورود شرکت‌کنندگان با لینک و بدون نصب، پرداخت ریالی.',
      robots: 'index, follow',
      jsonLd: WEBINAR_SCHEMA,
    }),
    loadComponent: () =>
      import('./features/webinar/webinar').then((m) => m.Webinar),
  },
  {
    path: 'alternatives',
    canActivate: [websiteOnlyGuard],
    data: seo({
      title: 'میت ایرانی: جایگزین گوگل میت، زوم و اسکای‌روم | روم‌کیت',
      ogTitle: 'جایگزین ایرانی گوگل میت و زوم | روم‌کیت',
      description:
        'مقایسهٔ منصفانهٔ روم‌کیت با Google Meet، Zoom و اسکای‌روم: سرور ایران، ورود بدون نصب، پرداخت ریالی، شروع رایگان تا ۱۰ نفر و پرو تا ۳۰۰ نفر.',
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
    canActivate: [websiteOnlyGuard],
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
    canActivate: [websiteOnlyGuard],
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
    // Store listings link here, so it stays reachable in App Mode (no guard).
    path: 'privacy',
    data: seo({
      title: 'سیاست حفظ حریم خصوصی | روم‌کیت',
      description:
        'روم‌کیت چه اطلاعاتی را نگه می‌دارد: نام نمایشی، حساب اختیاری، پیام‌های گفتگو، دسترسی دوربین و میکروفون با اجازهٔ شما، ابزار سنجش نصب Adtrace و راه درخواست حذف حساب.',
      robots: 'index, follow',
    }),
    loadComponent: () =>
      import('./features/privacy/privacy').then((m) => m.Privacy),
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
    path: 'payment/return',
    data: seo({
      title: 'بازگشت از درگاه | روم‌کیت',
      robots: 'noindex, nofollow',
    }),
    loadComponent: () =>
      import('./features/payment-return/payment-return').then(
        (m) => m.PaymentReturn,
      ),
  },
  {
    path: 'tenant/register',
    canActivate: [websiteOnlyGuard],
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
        title: 'ساخت حساب میزبان رایگان | روم‌کیت',
        description:
          'حساب رایگان روم‌کیت بسازید، اتاق‌های ثابت جلسه و کلاس آنلاین ایجاد کنید و تاریخچهٔ جلسات و اشتراک خود را یک‌جا مدیریت کنید.',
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
    path: 'agent-rooms',
    data: seo({
      title: 'اتاق‌های ایجنت‌ها | روم‌کیت',
      robots: 'noindex, nofollow',
    }),
    loadComponent: () =>
      import('./features/agent-rooms/agent-rooms-hub').then(
        (m) => m.AgentRoomsHub,
      ),
  },
  {
    path: 'agent-rooms/channels/:id',
    data: seo({
      title: 'کانال ایجنت | روم‌کیت',
      robots: 'noindex, nofollow',
    }),
    loadComponent: () =>
      import('./features/agent-rooms/agent-room-view').then(
        (m) => m.AgentRoomView,
      ),
  },
  {
    path: 'agent-rooms/:secret',
    data: seo({
      title: 'اتاق ایجنت | روم‌کیت',
      robots: 'noindex, nofollow',
    }),
    loadComponent: () =>
      import('./features/agent-rooms/agent-room-view').then(
        (m) => m.AgentRoomView,
      ),
  },
  // Legacy bookmarks and MCP links keep working seamlessly.
  { path: 'agent-room/panel', redirectTo: 'agent-rooms', pathMatch: 'full' },
  {
    path: 'agent-room/channels/:id/panel',
    redirectTo: 'agent-rooms/channels/:id',
    pathMatch: 'full',
  },
  {
    path: 'agent-room/:secret/panel',
    redirectTo: 'agent-rooms/:secret',
    pathMatch: 'full',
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
