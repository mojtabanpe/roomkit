# Adtrace Android SDK (https://github.com/adtrace/adtrace_sdk_android#qs-proguard)
-keep class io.adtrace.sdk.** { *; }
-keep public class io.adtrace.sdk.** { *; }
-keep class com.google.android.gms.common.ConnectionResult {
    int SUCCESS;
}
-keep class com.google.android.gms.ads.identifier.AdvertisingIdClient {
    com.google.android.gms.ads.identifier.AdvertisingIdClient$Info getAdvertisingIdInfo(android.content.Context);
}
-keep class com.google.android.gms.ads.identifier.AdvertisingIdClient$Info {
    java.lang.String getId();
    boolean isLimitAdTrackingEnabled();
}
-keep public class com.android.installreferrer.** { *; }

# Store install referrers (bazaar / myket flavors): keep the AIDL binder interfaces the SDKs bind to.
-keep class com.cafebazaar.referrersdk.** { *; }
-keep interface com.myket.installreferrer.** { *; }
-keep class com.myket.installreferrer.** { *; }
-dontwarn com.cafebazaar.referrersdk.**
-dontwarn com.myket.installreferrer.**
-dontwarn ir.cafebazaar.**
