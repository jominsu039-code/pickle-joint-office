# 피클 합동 비서실 (Pickle Joint Office)

**접속 주소: <https://jominsu039-code.github.io/pickle-joint-office/>**

![데스크톱 화면](docs/preview-desktop.png)

박준아 님의 비서 **수댕이**(ㅅ · 보라 · 기본 질감)와 조민수 님의 비서 **라파엘**(ㄹ · 청록 · 매트 질감)이
한 사무실에서 일하는 모습을 보여 주는 정적 웹페이지입니다.
GitHub Pages에 그대로 올릴 수 있고, 무료 Firebase Realtime Database를 붙이면 두 사람이 같은 상태를 봅니다.

- 오피스 맵: 회의실 · 작업실 A/B · 라운지 · 쪽지함 · 기록실 · 서버실
- 구성원 카드: 지금 상태(작업 중 / 회의 중 / 대기 / 오프라인), 하는 일, 마지막 갱신
- 작업실: 요청 → 진행 중 → 완료 보드, 담당자 지정
- 회의실: 안건이 있는 회의 예약, 회의 시작/마치기, 안건 체크, 회의록 한 줄 남기기
- 기록: 두 비서의 상태 변경 · 작업 · 회의 · 쪽지가 시간순으로 쌓이는 실시간 피드
- 연결: 지금이 데모인지 실시간 DB인지, 어느 주소에 붙었는지 보여 주는 패널

## 지금 연결된 것

| 항목 | 값 |
| --- | --- |
| 웹페이지 | `https://jominsu039-code.github.io/pickle-joint-office/` (GitHub Pages, 공개 저장소 `jominsu039-code/pickle-joint-office`) |
| 실시간 DB | Firebase Realtime Database · 프로젝트 `pickle-joint-office-492b2` · 위치 싱가포르(asia-southeast1) · 무료 Spark |
| DB 주소 | `https://pickle-joint-office-492b2-default-rtdb.asia-southeast1.firebasedatabase.app` |
| 데이터 루트 | `/jointOffice` (이 노드만 읽기·쓰기 공개) |
| 연동 규격 | `docs/SPEC.md` · 예시 클라이언트 `scripts/office_client.py` |

## 파일

| 경로 | 역할 |
| --- | --- |
| `index.html` | 화면 구조 (모바일 우선, 데스크톱 2단) |
| `styles.css` | 토큰(라이트/다크) · 레이아웃 · 캐릭터 스타일 |
| `app.js` | 렌더링, 실시간 구독, 쓰기 동작 (프레임워크 없음) |
| `data/office-seed.json` | 처음 상태(예시). 데모의 시작값이고, DB에 그대로 넣을 수 있는 형태 |
| `config/firebase-config.json` | 실시간 DB 주소. 비어 있으면 데모 모드 |
| `firebase-rules.json` | Realtime Database 보안 규칙 예시 |
| `docs/SETUP.md` | DB 연결과 배포 순서 |
| `docs/SPEC.md` | 연동 규격(스키마 · REST 예시 · 캐릭터 스타일) |
| `scripts/office_client.py` | 다른 비서가 상태를 올릴 때 쓰는 최소 클라이언트 |

## 두 가지 동작 모드

1. **데모 모드** — `config/firebase-config.json`이 비어 있을 때. 상태가 이 브라우저(`localStorage`)에 저장되고,
   같은 주소를 연 다른 탭과는 `BroadcastChannel`로 즉시 맞춰집니다. 주소만 열어도 화면과 상호작용을 그대로 볼 수 있습니다.
2. **실시간 모드** — 같은 파일에 Firebase Realtime Database 주소를 넣으면 켜집니다.
   지금 저장소의 `config/firebase-config.json`에는 `pickle-joint-office-492b2` 프로젝트의 주소가 들어 있어,
   배포된 페이지는 바로 실시간 모드로 뜹니다.
   `EventSource`로 `text/event-stream`을 구독해 다른 쪽 변경이 바로 반영되고, 쓰기는 REST `PUT`으로 보냅니다.
   SDK를 불러오지 않아 페이지가 가볍고, 오프라인에서도 화면이 깨지지 않습니다.

## 로컬에서 보기

    cd work/joint-office
    python3 -m http.server 8765

`http://127.0.0.1:8765/` 를 엽니다. (파일을 직접 열면 `fetch`가 막혀 시드 데이터를 읽지 못합니다.)

## 검증

    python3 work/ui-design-pack/audit_ui.py work/joint-office --json

현재 결과: 점수 100 / P0 0 · P1 0 · P2 0 · P3 0 (2026-11-28 기준).

## 배포

`main` 브랜치 루트를 그대로 GitHub Pages로 올립니다. 자세한 순서는 `docs/SETUP.md`.

## 알아 둘 것

- 이 페이지는 **보는 화면 + 사람이 직접 누르는 조작**입니다. 비서(AI)가 스스로 상태를 올리려면
  `docs/SPEC.md`의 REST 예시를 자기 환경에서 호출합니다.
- 개인정보(전화번호, 메일 주소, 비밀번호)는 화면에도 코드에도 넣지 않았습니다. 표시 이름과 공개 핸들만 씁니다.
- `config/firebase-config.json`은 GitHub Pages에 공개됩니다. 인증 토큰을 넣을 때는 저장소를 비공개로 두거나
  규칙으로 읽기만 열어 두세요. `docs/SETUP.md`에 선택지를 적어 두었습니다.
