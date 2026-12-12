# HNNShare Android 화면 공유

Android 8.0 이상에서 HNNShare 방에 휴대전화 화면을 전송합니다. 방 참가자는 기존 HNNShare 웹 화면에서 영상을 볼 수 있습니다. Android 앱은 전송 전용이며 영상만 공유합니다.

## 사용하기

1. 웹에서 만든 `https://hnnshare.duckdns.org/r/<방 코드>` 링크나 32자리 방 코드를 복사합니다.
2. Android 앱에 링크 또는 방 코드를 붙여넣고 닉네임을 입력한 다음 **입장하기**를 누릅니다.
3. **화면 공유 시작**을 누르고 Android 창에서 공유를 허용합니다. 한 앱과 전체 화면 중 선택할 수 있는 기기에서는 전체 화면을 선택하면 앱을 전환해도 화면이 계속 전송됩니다.
4. 앱이나 HNNShare 알림에서 **화면 공유 중지**를 누르면 방에 남은 상태로 전송을 끝냅니다. Android의 화면 공유 표시에서도 중지할 수 있습니다. **방 나가기**를 누르면 방 연결도 끊습니다.

Android 13 이상에서 알림을 허용하면 다른 앱을 사용하면서 HNNShare 알림으로 공유를 중지할 수 있습니다. 방 연결이 끊기면 전송이 끝나며 다시 입장할 때 Android의 새 공유 승인이 필요합니다.

## 빌드 및 설치

JDK 17, Gradle 8.13, Android SDK 플랫폼 36, Android SDK Build-Tools 35.0.0을 설치합니다. 기기에 명령으로 설치하려면 Android SDK Platform-Tools도 설치합니다. `ANDROID_HOME`은 Android SDK 경로로 설정합니다. Android Studio에서는 `mobile/android`를 열고 Gradle JDK 17을 선택합니다.

저장소 루트에서 실행합니다.

```sh
gradle -p mobile/android :app:testDebugUnitTest :app:assembleDebug
adb install -r mobile/android/app/build/outputs/apk/debug/app-debug.apk
```

APK의 패키지 ID는 `org.duckdns.hnnshare.mobile`입니다. 이미 다른 키로 서명된 같은 패키지가 설치된 기기에서는 동일한 서명 키를 사용해야 업데이트할 수 있습니다.

## 기기 확인

- 웹에서 방을 열고 Android 앱에서 그 초대 링크로 입장합니다. 첫 화면 공유 창을 취소하고, 다시 눌러 승인합니다.
- 웹에서 Android 화면과 참가자 닉네임을 확인합니다. Android에서 다른 앱으로 전환하고 기기를 회전한 뒤 웹 영상이 계속 들어오는지 확인합니다.
- 앱 내 버튼, 알림, Android 화면 공유 표시에서 각각 전송을 중지합니다. 웹 화면 타일이 사라지고, 새 승인으로 다시 전송할 수 있는지 확인합니다.
- 공유 중 **방 나가기**를 누르거나 네트워크를 끊은 뒤 앱의 상태와 웹 화면 타일이 정리되는지 확인합니다.

앱은 운영 서비스 `https://hnnshare.duckdns.org`와 같은 호스트의 `wss://` LiveKit 시그널링에 연결합니다. [Android 화면 공유 문서](https://developer.android.com/media/grow/media-projection) · [LiveKit Android SDK 2.29.2](https://github.com/livekit/client-sdk-android/releases/tag/v2.29.2)
