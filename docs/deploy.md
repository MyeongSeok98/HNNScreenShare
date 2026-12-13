# HNNShare 외부 접속 배포

외부 참가자는 열린 방 목록에서 방 비밀번호를 입력하거나 HTTPS 초대 링크를 열어 입장한다. LiveKit은 화면 영상과 앱 오디오를 전달한다.

## 집에서 직접 운영

Windows PC 또는 64비트 Raspberry Pi OS에서 웹 서버, Caddy, LiveKit을 같은 장치에 실행한다. 먼저 공유기가 표시하는 WAN IPv4가 실제 인터넷 IPv4와 일치하는지 확인한다. 공유기 WAN 주소가 사설 주소이거나 통신사 NAT 대역인 `100.64.0.0/10`이면 앞단 장비에서도 포트 전달이 가능해야 한다. 직접 연결할 수 없는 회선에서는 아래의 LiveKit Cloud 방식을 사용할 수 있다. [LiveKit 자체 호스팅](https://docs.livekit.io/transport/self-hosting/deployment/)

1. 호스트 컴퓨터의 LAN IP를 공유기의 DHCP 예약으로 고정한다. 도메인 또는 DDNS 이름을 집의 공인 IPv4로 연결한다. 이 구성은 IPv4를 사용하므로 연결을 검증하기 전에는 별도의 AAAA 레코드를 만들지 않는다.
2. 공유기에서 아래 포트를 호스트 컴퓨터의 같은 번호로 포워딩하고 해당 포트만 운영체제 방화벽에서 허용한다. 웹 브라우저에 사용하는 주소가 내부에서만 열리지 않으면 공유기의 NAT 루프백 지원을 확인하거나 내부 DNS에서 같은 도메인을 호스트의 LAN IP로 연결한다.

| 인바운드 포트 | 역할 |
|---|---|
| TCP 443 | HTTPS 페이지, LiveKit WSS 및 TLS-ALPN-01 인증서 검증 |
| UDP 7902 | LiveKit WebRTC 미디어 |
| TCP 7901 | 직접 UDP 연결이 불가능할 때 사용하는 ICE/TCP |
| UDP 3478 | LiveKit TURN/UDP |

주소는 `https://`로 연다. Caddy는 TCP 443으로 인증서를 검증하고 갱신한다. [Let's Encrypt TLS-ALPN-01](https://letsencrypt.org/docs/challenge-types/#tls-alpn-01)

웹 내부 포트 5180과 LiveKit 내부 API 포트 7900은 Caddy 또는 같은 장치에서만 사용한다. TURN이 집 공유기의 NAT 루프백에 막히는 경우 `deploy/livekit.yaml`의 `allow_restricted_peer_cidrs`에 **호스트 자신의 예약된 LAN IPv4 한 개**를 `/32`로 설정한다. UDP와 7901/TCP가 모두 제한된 네트워크에는 별도 TURN/TLS가 필요하다. [LiveKit 포트와 방화벽](https://docs.livekit.io/transport/self-hosting/ports-firewall/)

### Windows에서 실행

Node.js 24 이상과 Caddy를 설치한다. 프로젝트 폴더에서 다음을 실행한다. [Caddy 설치](https://caddyserver.com/docs/install)

```powershell
npm.cmd ci
npm.cmd run setup
npm.cmd run build
Copy-Item deploy/hnnshare.env.example .env.deploy
```

`.env.deploy`에서 `HNNSHARE_PUBLIC_ORIGIN`과 `LIVEKIT_URL`에 같은 실제 도메인을 각각 `https://`, `wss://` 형식으로 입력한다. 다음 명령으로 `LIVEKIT_API_SECRET` 값을 생성한다. 값은 서버 환경 파일에 보관한다.

```powershell
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

프로젝트 폴더를 연 터미널 세 개에서 아래 순서로 실행한다. Caddy에 넣는 주소는 `.env.deploy`의 공개 주소와 같아야 한다.

```powershell
npm.cmd run start:sfu
```

```powershell
npm.cmd run start:public
```

```powershell
$env:HNNSHARE_PUBLIC_ORIGIN = 'https://share.example.net'
caddy run --config deploy/Caddyfile --adapter caddyfile
```

### 관리자 통계

운영 웹 서버를 시작한 뒤 서버 PC의 브라우저에서 [관리자 통계](http://127.0.0.1:5181/admin)를 열 수 있다. 최근 5분, 30분, 1시간을 선택해 서버, 송출자, 시청자, 네트워크 그래프를 본다. **JSON 내보내기**는 해당 기간의 익명화된 측정값과 단위를 저장한다. 이미 방에 들어가 있던 참가자의 브라우저는 새 버전 페이지로 다시 입장한 뒤 통계를 보내기 시작한다.

관리자 포트는 서버 PC 내부에서만 열리며 Caddy와 공유기 설정에 추가할 필요가 없다. `.env.deploy`에서 `HNNSHARE_ADMIN_PORT`로 바꿀 수 있다. 로컬 테스트 서버의 기본 관리자 포트는 `5182`다.

서버 업로드 점유율은 `.env.deploy`의 `HNNSHARE_UPLOAD_CAPACITY_MBPS`에 이 회선에서 측정한 업로드 용량을 입력하면 표시된다. 예를 들어 `150`은 150Mbps다. 전송량은 기본 경로의 네트워크 어댑터 전체를 기준으로 한다. 서버 PC에 어댑터가 여러 개 있으면 `HNNSHARE_DIAGNOSTICS_INTERFACE`에 Windows의 어댑터 이름 또는 Linux의 장치 이름을 지정할 수 있다.

운영 통계는 `.runtime/diagnostics.sqlite`에 최근 1시간을 보관한다. 영상과 음성은 통계 저장이나 내보내기에 포함되지 않는다. 브라우저가 제공하지 않는 지표는 그래프에서 공백으로 표시한다.

### Raspberry Pi로 이동

Raspberry Pi OS 64비트에서 Node.js 24, Caddy, `linux_arm64`용 LiveKit을 설치한다. LiveKit 실행 파일을 `PATH`의 `livekit-server`로 두거나 `LIVEKIT_SERVER_BINARY`로 위치를 지정한다. 프로젝트와 운영 설정을 옮기고 `npm ci`, `npm run build`, `npm run start:sfu`, `npm run start:public`을 실행한다. Caddy는 같은 설정을 사용한다. Windows에서 사용한 공개 도메인의 포트포워딩을 Pi의 예약 IP로 변경한다. 전환 전에 열었던 방은 새 서버에서 다시 만들고 새 링크를 공유한다. [Raspberry Pi OS](https://www.raspberrypi.com/documentation/computers/os.html) · [LiveKit 릴리스](https://github.com/livekit/livekit/releases/tag/v1.13.11)

## LiveKit Cloud로 시험

LiveKit Cloud 프로젝트의 WSS URL과 API 키를 준비한다. `.env.deploy`의 `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`에 프로젝트 값을 넣고 `LIVEKIT_API_URL` 줄을 삭제한다. 웹과 방 API를 HTTPS 도메인 또는 동일한 Host를 보존하는 터널로 연결하고, 그 HTTPS 주소를 `HNNSHARE_PUBLIC_ORIGIN`으로 지정한다. `npm run build` 후 `npm run start:public`을 사용한다. 웹 호스트에서 인바운드 WebRTC 포트를 열 필요가 없다. 임시 HTTPS 터널 주소가 바뀌면 `HNNSHARE_PUBLIC_ORIGIN`을 갱신하고 앱을 재시작한다. [LiveKit Cloud 연결](https://docs.livekit.io/intro/basics/connect/) · [Cloudflare Quick Tunnel](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/)

## 외부 접속 확인

1. 집 밖 네트워크의 Windows PC에서 공개 HTTPS 주소를 열어 인증서 경고 없이 들어오는지 확인한다.
2. 방 제목과 입장 비밀번호로 방을 만들고 초대 링크를 다른 외부 네트워크의 참가자에게 전달한다. 초대 링크로 바로 입장되는지, 양쪽에서 영상과 앱 오디오가 송수신되는지 확인한다.
3. 자동 시험에서 TURN만 허용하려면 `SIDEBY_TEST_ORIGIN`에 공개 HTTPS 주소를 지정하고 `node --env-file=.env.deploy tests/invites.mjs --relay`를 실행한다. 이 시험은 실제 영상 수신에 사용된 TURN 할당을 확인한다.
