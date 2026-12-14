# HNNShare 데스크톱 앱

## Windows

Windows x64 배포본의 ZIP을 모두 풀고 `HNNShare.exe`를 연다. 앱은 공개 HNNShare 서버에 연결한다.

- 홈 화면에서 방 제목과 입장 비밀번호로 방을 만들거나, 열린 방 목록에서 방을 선택하고 비밀번호로 입장한다.
- 초대받았다면 **방 → 초대 링크로 입장** 또는 **Ctrl+L**을 누르고 받은 HTTPS 링크를 붙여넣는다. 링크에 포함된 초대 코드만 붙여넣어도 비밀번호 없이 입장한다.
- 화면 공유를 시작할 때 앱 창을 선택하면 영상 송출이 시작된다. 앱 오디오 캡처가 준비되면 소리가 나기 전에도 오디오 트랙이 연결된다. 웹 시청자는 같은 초대 링크로 들어올 수 있다.
- Windows 10 버전 2004 이상에서 프로세스별 오디오 캡처를 시도한다. 해당 창에서 오디오를 확보하기 어려우면 영상만 공유할 수 있다. 같은 브라우저 프로세스의 다른 창이나 탭 소리는 함께 잡힐 수 있다. 게임에 따라 별도 프로세스에서 재생되는 소리는 캡처 범위에 포함되지 않을 수 있다.

### 개발과 배포

Windows x64에 Node.js 24와 .NET 10 SDK가 필요하다. 프로젝트 루트에서 실행한다.

```powershell
npm.cmd --prefix desktop ci
npm.cmd --prefix desktop exec -- electron --version
npm.cmd --prefix desktop run package:win
```

생성한 ZIP은 `desktop/release`에 있다. 개발 실행은 `npm.cmd --prefix desktop run start`를 사용한다. 공개 운영 환경에서는 `node --env-file=.env.deploy desktop/tests/public-smoke.mjs`로 테스트 전용 창을 공유하고 다른 앱의 소리 유입 여부를 확인할 수 있다.

## Mac

macOS 13 Ventura 이상을 대상으로 한다. Apple Silicon(M 시리즈)은 `mac-arm64`, Intel Mac은 `mac-x64` ZIP을 풀고 `HNNShare.app`을 연다.

- 홈 화면에서 방을 만들거나 **방 → 초대 링크로 입장…** 또는 **⌘L**로 Windows와 웹 사용자가 보낸 링크를 붙여넣는다.
- 처음 공유할 때 macOS가 화면 기록 권한을 요청한다. 필요하면 **시스템 설정 → 개인정보 보호 및 보안 → 화면 및 시스템 오디오 녹음**에서 HNNShare를 허용하고 앱을 다시 연다. Ventura에서는 메뉴 이름이 **화면 기록**으로 표시될 수 있다.
- 공유할 창을 고르면 영상이 시작되고 오디오 캡처가 준비되면 트랙이 연결된다. 소리는 창을 소유한 앱 단위로 캡처하므로 같은 브라우저 앱의 다른 창이나 탭 소리가 포함될 수 있다. 해당 앱에서 오디오를 받을 수 없으면 영상으로 공유한다.

### Mac 빌드

macOS에 Node.js 24와 Xcode Command Line Tools를 설치하고 프로젝트 루트에서 실행한다. 기본값은 빌드에 사용하는 Mac의 아키텍처다. 끝에 `-- --arch=x64` 또는 `-- --arch=arm64`를 붙여 대상을 지정할 수 있다.

```sh
npm --prefix desktop ci --ignore-scripts
npm --prefix desktop run package:mac
```

생성한 `HNNShare-<버전>-mac-<아키텍처>.zip`은 `desktop/release`에 있다. GitHub Actions에 이 코드가 반영되면 **Build HNNShare for macOS**를 수동 실행해 두 아키텍처의 ZIP을 받을 수 있다. 이 빌드는 테스트용 임시 서명(ad hoc)을 사용하므로 Gatekeeper에서 바로 열리지 않을 수 있다. 정식 배포본은 Developer ID 서명과 Apple 공증을 거쳐 준비한다.

실기기에서는 Mac과 Windows 또는 웹 브라우저가 같은 방에 들어가는지 확인한다. Mac에서 앱 창을 공유한 상태로 다른 앱의 소리를 재생하고, 시청자가 선택한 앱 소리만 듣는지 확인한다. 선택한 창을 닫으면 송출과 오디오가 함께 종료되는지 확인한다.

운영 테스트 환경 파일과 Chrome, Edge가 있는 Mac에서는 화면 기록 권한을 먼저 허용하고 아래 명령으로 앱과 웹 간 송출, 오디오 분리, 초대 링크 재입장을 검증할 수 있다. `HNNSHARE_DESKTOP_EXE`는 압축을 푼 앱의 실행 경로로 바꾼다.

```sh
npm ci
HNNSHARE_DESKTOP_EXE='/Applications/HNNShare.app/Contents/MacOS/HNNShare' \
  node --env-file=.env.deploy desktop/tests/public-smoke.mjs
```

## GitHub Releases

PR 병합이나 직접 푸시로 `master` 브랜치가 갱신되면 **Publish HNNShare desktop release**가 Windows x64, Mac Apple Silicon, Mac Intel 빌드를 실행한다. 세 ZIP이 모두 준비되면 GitHub 저장소의 **Releases**에 한 번에 게시한다.

릴리스 태그는 `v0.1.0+build.1`처럼 데스크톱 버전과 Actions 빌드 번호를 사용한다. 같은 앱 버전의 후속 빌드도 별도 릴리스로 남는다.
