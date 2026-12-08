# HNNShare Windows 앱

Windows x64 배포본의 ZIP을 모두 풀고 `HNNShare.exe`를 연다. 앱은 공개 HNNShare 서버에 연결한다.

- 새 방은 홈 화면에서 기존 방 생성 코드로 만든다.
- 초대받았다면 **방 → 초대 링크로 입장** 또는 **Ctrl+L**을 누르고 받은 HTTPS 링크를 붙여넣는다. 링크에 포함된 방 코드만 붙여넣어도 된다. 앱이 방 페이지를 열면 닉네임으로 입장한다.
- 화면 공유를 시작할 때 앱 창을 선택한다. 게임 소리를 확인하고 기존 **창 소리 분리 확인**을 통과하면 송출이 시작된다. 웹 시청자는 같은 초대 링크로 들어올 수 있다.
- Windows 10 버전 2004 이상에서 프로세스별 오디오 캡처를 시도한다. 해당 창에서 오디오를 확보하기 어려우면 영상만 공유할 수 있다. 같은 브라우저 프로세스의 다른 창이나 탭 소리는 함께 잡힐 수 있다. 게임에 따라 별도 프로세스에서 재생되는 소리는 캡처 범위에 포함되지 않을 수 있다.

## 개발과 배포

Windows x64에 Node.js 24와 .NET 10 SDK가 필요하다. 프로젝트 루트에서 실행한다.

```powershell
npm.cmd --prefix desktop ci
npm.cmd --prefix desktop exec -- electron --version
npm.cmd --prefix desktop run package:win
```

생성한 ZIP은 `desktop/release`에 있다. 개발 실행은 `npm.cmd --prefix desktop run start`를 사용한다. 공개 운영 환경의 방 생성 코드가 있는 프로젝트에서는 `node --env-file=.env.deploy desktop/tests/public-smoke.mjs`로 테스트 전용 창을 공유하고 다른 앱의 소리 유입 여부를 확인할 수 있다.
