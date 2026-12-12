# HNNShare iPhone 화면 공유

HNNShare 방에 iPhone 화면을 송출하는 SwiftUI 앱이다. iOS 16 이상에서 ReplayKit 방송 업로드 확장 프로그램을 사용한다. 화면 영상은 기존 웹 방에서 볼 수 있다.

## 빌드와 설치

Mac에서 Xcode 26.0 이상과 [XcodeGen 2.45.3](https://github.com/yonaskolb/XcodeGen/releases/tag/2.45.3)을 설치한다. 첫 빌드에서 Swift Package Manager가 고정된 [LiveKit Swift SDK 2.20.1](https://github.com/livekit/client-sdk-swift/tree/2.20.1)과 종속 패키지를 받는다.

```sh
cd mobile/ios
xcodegen generate
xcodebuild -project HNNShare.xcodeproj -scheme HNNShare \
  -destination 'generic/platform=iOS Simulator' CODE_SIGNING_ALLOWED=NO build
open HNNShare.xcodeproj
```

실제 iPhone에 설치하려면 Xcode의 Signing & Capabilities에서 `HNNShare`와 `HNNShareBroadcast` 타깃에 동일한 Apple 개발 팀을 선택한다. 두 App ID `org.duckdns.hnnshare.ios` 및 `org.duckdns.hnnshare.ios.broadcast`에 App Groups 기능을 켜고, 양쪽 프로비저닝 프로파일에 `group.org.duckdns.hnnshare.ios`가 포함되도록 등록한다. 이 App Group을 등록할 수 있는 팀 계정이 필요하다. 번들 ID나 그룹 ID를 바꿀 때는 `project.yml`, `Config/AppGroup.entitlements`, `Shared/BroadcastSession.swift`에서 함께 맞춘다. Xcode에서 `HNNShare` 스킴과 연결된 iPhone을 선택해 실행한다.

## 방송하기

1. 웹에서 만든 방의 초대 링크 또는 방 코드를 앱에 붙여 넣고, 닉네임을 입력한 뒤 **방 확인**을 누른다.
2. **화면 공유 시작** 옆의 방송 버튼을 누르고 iOS 창에서 **방송 시작**을 선택한다. 시스템이 방송을 시작하면 확장 프로그램이 방에 입장하고 화면 영상을 게시한다.
3. 방송 메뉴 또는 제어 센터에서 방송을 중지한다. 앱으로 돌아와 **방 나가기**를 누르거나 같은 방에서 **공유 다시 준비**를 선택할 수 있다.

App Group에는 사용자가 준비한 방, 닉네임, 방송 상태를 기록한다. 접속 토큰은 방송 확장 프로그램이 시작된 뒤 요청하고 해당 프로세스의 메모리에서 사용한다. LiveKit 연결과 화면 영상 게시가 확장 프로그램 안에서 진행되므로, 앱을 전환할 때 HNNShare UI 프로세스의 실행에 의존하지 않는다. 마이크와 앱 오디오 샘플은 전송하지 않는다. 준비 상태에서 3분 이내에 방송을 시작할 수 있다.

## 확인

`HNNShare` 스킴의 테스트에서 초대 링크, WSS 호스트, 닉네임 길이 규칙을 확인한다. ReplayKit 방송은 실제 iPhone에서 확인한다.

- 별도 브라우저에서 같은 방을 열고 iPhone 방송을 시작한다. 웹에서 참가자 이름과 화면이 보이는지 확인한다.
- 디버거를 분리한 상태에서 여러 앱을 전환하며 최소 5분 동안 송출한다. 화면 회전 후 영상 방향과 소리가 전송되지 않는지도 확인한다.
- iPhone 제어 센터에서 방송을 중지한 뒤 영상과 참가자가 웹에서 사라지는지 확인한다. 같은 방에서 방송을 재시작하고, 방 연결이 끊긴 경우에도 방송 종료 상태가 표시되는지 확인한다.
