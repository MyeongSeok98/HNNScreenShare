# HNNShare 모바일 화면 송출

## 모바일 웹

초대 링크를 브라우저에서 열어 방에 입장하고 시청할 수 있다. 화면 캡처를 지원하는 모바일 브라우저에서는 **화면 공유**를 누르고 권한을 허용하면 같은 방으로 영상이 전송된다. iOS 27 Safari는 웹 화면 캡처를 지원한다. Android Chrome은 현재 웹에서 시청할 수 있다. [브라우저 지원 현황](https://web-platform-dx.github.io/web-features-explorer/features/screen-capture/)

휴대전화에서 공유할 때는 화면 영상을 전송한다.

## Android

Android 8.0 이상을 대상으로 한다. Java 17, Gradle 8.13, Android SDK 36으로 프로젝트 루트에서 빌드한다.

```sh
gradle -p mobile/android :app:testDebugUnitTest :app:assembleDebug
```

테스트용 APK는 `mobile/android/app/build/outputs/apk/debug/app-debug.apk`에 있다. GitHub Actions의 **Build HNNShare mobile**을 수동 실행해도 **HNNShare-Android-debug** 아티팩트에서 받을 수 있다. 기기 설치 방법은 [Android 설치 안내](android/README.md)를 참고한다.

## iPhone

iOS 16 이상을 대상으로 한다. Mac에서 Xcode 26과 XcodeGen으로 프로젝트를 생성한다.

```sh
cd mobile/ios
xcodegen generate
open HNNShare.xcodeproj
```

실기기에 설치하려면 Xcode에서 앱과 화면 방송 확장 모두 같은 Apple 개발 팀으로 서명하고 두 대상에 공통 App Group을 사용한다. 앱에서 화면 공유를 누르고 시스템의 방송 화면에서 **방송 시작**을 누른다. GitHub Actions의 iOS 작업은 실기기 대상 소스와 방송 확장을 서명 없이 컴파일한다.

자세한 설정과 검증 절차는 [iPhone 설치 안내](ios/README.md)를 참고한다.
