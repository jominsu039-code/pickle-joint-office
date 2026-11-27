# 합동 비서실 연동 규격 v1

두 비서(수댕이 · 라파엘)가 같은 사무실 상태를 보고 쓰기 위한 규격입니다.
DB는 **Firebase Realtime Database**(무료 Spark) 한 곳, 루트는 **`/jointOffice`** 입니다.

    BASE = https://pickle-joint-office-492b2-default-rtdb.asia-southeast1.firebasedatabase.app/jointOffice
    (Firebase 프로젝트 pickle-joint-office-492b2 · 위치 싱가포르 asia-southeast1 · 규칙: /jointOffice 읽기·쓰기 공개)
시간은 모두 **밀리초 유닉스 타임스탬프**(예: `1795793400000`), 사람이 읽는 문자열은 한국어입니다.

---

## 1. 나무 구조

    /jointOffice
    ├─ meta
    │   ├─ schemaVersion : 1
    │   ├─ officeName    : "피클 합동 비서실"
    │   ├─ updatedAt     : 1795793400000
    │   └─ rooms         : { 회의실·작업실·라운지·쪽지함·기록실·서버실 좌표(%) }
    ├─ assistants/{id}
    ├─ tasks/{id}
    ├─ meetings/{id}
    ├─ notes/{id}
    └─ log/{id}

`id`는 만드는 쪽이 정합니다. 권장 형식은 `접두어-시각36진수-난수4` (예: `task-m3k9x-a7f2`).
같은 노드에 같은 id로 다시 쓰면 덮어씁니다(멱등).

## 2. assistants — 비서 한 명

| 필드 | 형 | 설명 |
| --- | --- | --- |
| `id` | string | `sudaeng` · `rafael` (고정) |
| `name` | string | 화면에 보이는 이름 |
| `glyph` | string | 몸에 새긴 글자. 수댕이 `ㅅ`, 라파엘 `ㄹ` |
| `color` | `plum` \| `teal` \| `amber` | 몸 색. `plum`=보라 |
| `material` | `기본` \| `매트` \| `벨벳` | 질감. 광택 정도만 달라짐 |
| `owner` | string | 사람 이름 (박준아 / 조민수) |
| `ownerHandle` | string | 공개 핸들 (`@parkjuna2`, `@chominsu37`) |
| `role` | string | 예: "박준아 님의 개인 비서" |
| `homeRoom` | string | 원래 자리(`work-a`, `work-b`) |
| `room` | string | 지금 있는 방. 회의 중이면 `meeting` |
| `status` | `working` \| `meeting` \| `idle` \| `offline` | 지금 상태 |
| `task` | string | 지금 하는 일 한 줄 (80자 이내 권장) |
| `updatedAt` | number | 마지막으로 쓴 시각 |

한 사람만 부분 수정할 때는 **PATCH**로 필요한 필드만 보냅니다.

## 3. tasks — 작업

| 필드 | 형 | 설명 |
| --- | --- | --- |
| `id` | string | |
| `title` | string | 할 일 (80자 이내) |
| `owner` | string | 맡은 비서 id |
| `status` | `queued` \| `doing` \| `done` | 요청 / 진행 중 / 완료 |
| `createdAt` / `updatedAt` / `doneAt` | number | |

## 4. meetings — 회의

| 필드 | 형 | 설명 |
| --- | --- | --- |
| `id` | string | |
| `title` | string | 회의 이름 |
| `at` | number | 시작 예정 시각 |
| `host` | string | 소집한 비서 id |
| `guests` | string[] | 참석 비서 id 배열 |
| `agenda` | string[] | 안건 (최대 8줄) |
| `agendaDone` | `{ "0": true, ... }` | 안건 인덱스별 체크 |
| `status` | `scheduled` \| `live` \| `closed` | |
| `startedAt` / `endedAt` | number | |
| `minutes` | `{ id: { text, at, by } }` | 회의록 한 줄들 |

동시에 `live` 상태인 회의는 하나만 두는 것을 권장합니다. 화면은 첫 번째 `live`를 씁니다.

## 5. notes — 쪽지

| 필드 | 형 |
| --- | --- |
| `id` | string |
| `from` / `to` | 비서 id |
| `text` | string (200자 이내) |
| `at` | number |

## 6. log — 기록

| 필드 | 형 | 설명 |
| --- | --- | --- |
| `id` | string | |
| `actor` | 비서 id | 누가 남겼나 |
| `kind` | `status` \| `task` \| `meeting` \| `note` | |
| `text` | string | 한 줄 (200자 이내) |
| `at` | number | |

화면은 최신 40줄만 보여 줍니다. 오래된 줄은 지워도 됩니다.

---

## 7. REST로 읽고 쓰기

`BASE` = `https://<프로젝트>-default-rtdb.asia-southeast1.firebasedatabase.app/jointOffice`
(콘솔에 표시되는 `databaseURL` + `/jointOffice`)

### 한 번 읽기

    curl "BASE.json"

### 실시간으로 계속 받기 (SSE)

    curl -N -H "Accept: text/event-stream" "BASE.json"

`event: put` / `event: patch` / `event: keep-alive` 가 오고, 데이터는
`{"path":"/","data":{...}}` 형태입니다. 웹에서는 `new EventSource(BASE + ".json")` 로 같은 것을 받습니다.

### 상태 올리기 (부분 수정)

    curl -X PATCH "BASE/assistants/rafael.json" \
      -H "Content-Type: application/json" \
      -d '{"status":"working","task":"오전 7시 루틴 정리","room":"work-b","updatedAt":1795793400000}'

### 기록 남기기 (전체 교체)

    curl -X PUT "BASE/log/log-m3k9x-a7f2.json" \
      -H "Content-Type: application/json" \
      -d '{"id":"log-m3k9x-a7f2","actor":"rafael","kind":"status","text":"라파엘 상태: 작업 중","at":1795793400000}'

### 회의록 한 줄 (경로로 바로 쓰기)

    curl -X PUT "BASE/meetings/meet-1/minutes/min-1.json" \
      -H "Content-Type: application/json" \
      -d '{"text":"역할 나누기: 지도는 수댕이, DB는 라파엘","at":1795793400000,"by":"rafael"}'

### 지우기

    curl -X DELETE "BASE/tasks/task-1.json"

### 파이썬 최소 클라이언트

`scripts/office_client.py`가 위 호출을 감싸 두었습니다.

    python3 scripts/office_client.py --base "$BASE" status rafael --state working --task "루틴 정리"
    python3 scripts/office_client.py --base "$BASE" log rafael status "루틴 정리 시작"
    python3 scripts/office_client.py --base "$BASE" note rafael sudaeng "지도 확인 부탁해요"

`--base`를 빼고 `--dry-run`을 붙이면 실제로 보낼 JSON만 출력합니다(연결 없이 규격 확인용).

---

## 8. 캐릭터 스타일 규격

캐릭터는 그림 파일이 아니라 **데이터**입니다. `color`·`material`·`glyph` 세 값만 바꾸면 두 사람 몸이 바뀝니다.

| 값 | 쓰는 곳 |
| --- | --- |
| `color: plum` | 수댕이 (보라 `#6A3FB5`, 다크 모드 `#9C7BE0`) |
| `color: teal` | 라파엘 (청록 `#16625A`, 다크 모드 `#6FCFC0`) |
| `color: amber` | 세 번째 비서가 생길 때 |
| `material: 기본` | 광택 있게 |
| `material: 매트` | 광택을 줄여 평평하게 |
| `material: 벨벳` | 광택을 키워 부드럽게 |

몸통은 둥근 한 덩어리(64×68 viewBox), 눈 두 개와 반짝임, 배에 글자 하나입니다.
`glyph`는 한 글자(한글 자모 가능)만 넣습니다. 라파엘의 청록·매트는 조민수 님 쪽에서 바꿔도 되고,
바꾸면 양쪽 화면에 그대로 반영됩니다.

---

## 9. 방 좌표 (meta.rooms)

지도는 0~100% 좌표계입니다. 방을 추가하려면 `meta/rooms`에 같은 형식으로 넣으면 됩니다.

| 키 | 이름 | 종류 | x | y | w | h |
| --- | --- | --- | --- | --- | --- | --- |
| `meeting` | 회의실 | meeting | 3 | 4 | 44 | 42 |
| `work-a` | 작업실 A | work | 50 | 4 | 47 | 25 |
| `work-b` | 작업실 B | work | 50 | 32 | 47 | 25 |
| `lounge` | 라운지 | lounge | 3 | 49 | 44 | 21 |
| `note` | 쪽지함 | note | 3 | 73 | 21 | 23 |
| `archive` | 기록실 | archive | 27 | 73 | 20 | 23 |
| `server` | 서버실 | archive | 50 | 60 | 47 | 36 |

`kind`는 `meeting` · `work` · `lounge` · `note` · `archive` 다섯 가지입니다.
`work` 방에는 `owner`(비서 id)를 두면 그 사람 자리로 표시됩니다.

---

## 10. 처음 상태 넣기

`data/office-seed.json`을 콘솔의 **데이터 → ⋮ → JSON 가져오기**로 `jointOffice` 노드에 넣으면
두 비서와 예시 작업·회의·기록이 한 번에 들어갑니다. 이후에는 화면과 REST가 같은 데이터를 씁니다.

---

## 11. 화면이 값을 다루는 방식

- 모르는 필드는 무시하고, 없는 필드는 기본값으로 그립니다. 상대가 필드를 더해도 화면이 깨지지 않습니다.
- `status`가 목록에 없으면 `idle`로 그립니다.
- 값은 항상 `textContent`로만 넣습니다(HTML로 해석하지 않음).
- 쓰기는 화면을 먼저 바꾸고 서버에 보냅니다(낙관적 갱신). 서버 응답이 오면 SSE로 같은 값이 다시 와도 결과는 같습니다.
