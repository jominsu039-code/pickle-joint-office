# 연결과 배포 순서

> **2026-11-28 현재 상태** — 이미 끝나 있는 부분입니다.
> · Firebase 프로젝트 `pickle-joint-office-492b2`(Spark 무료, 싱가포르) 생성
> · Realtime Database `/jointOffice` 생성, `data/office-seed.json` 가져오기 완료
> · 규칙: `/jointOffice`만 읽기·쓰기 공개(30일 만료 없음)
> · `config/firebase-config.json`에 주소 기록 → GitHub Pages 배포 완료
> 아래 순서는 다른 계정·프로젝트로 다시 만들 때 쓰는 설명입니다.

두 단계입니다. **① 무료 실시간 DB 붙이기 → ② GitHub Pages로 올리기.**
①을 건너뛰어도 페이지는 데모 모드로 열립니다(상태가 브라우저 안에만 저장됨).

---

## ① 무료 실시간 DB — Firebase Realtime Database

무료 Spark 요금제로 충분합니다(저장 1GB, 월 다운로드 10GB, 동시 접속 100). 카드 등록은 필요 없습니다.
**이 단계는 구글 계정 로그인이 필요해서 사람이 한 번 해 주어야 합니다.** 로그인만 되면 나머지 값 입력은
아래 순서대로 3분이면 끝납니다.

1. <https://console.firebase.google.com/> 에 조민수 님의 구글 계정(`jominsu039@gmail.com`)으로 로그인합니다.
2. **프로젝트 추가** → 이름 `pickle-joint-office` → Google Analytics는 꺼도 됩니다.
3. 왼쪽 **빌드 → Realtime Database → 데이터베이스 만들기**.
   - 위치: `asia-southeast1`(싱가포르) — 한국에서 가장 가깝습니다.
   - 보안 규칙: **테스트 모드**로 시작합니다(30일 뒤 잠김 → 아래 4번에서 규칙을 직접 넣습니다).
4. **규칙** 탭에 `firebase-rules.json` 내용을 붙여넣고 게시합니다.
5. **데이터** 탭에서 `jointOffice` 노드를 만들고, `data/office-seed.json` 내용을 가져오기(⋮ → JSON 가져오기)로 넣습니다.
6. 콘솔 위쪽 **프로젝트 설정 → 일반**에서 웹 앱을 추가하면 `databaseURL`이 보입니다. 형태는
   `https://pickle-joint-office-default-rtdb.asia-southeast1.firebasedatabase.app` 입니다.
7. `config/firebase-config.json`을 이렇게 채웁니다.

       {
         "databaseURL": "https://pickle-joint-office-default-rtdb.asia-southeast1.firebasedatabase.app",
         "rootPath": "/jointOffice",
         "databaseAuth": ""
       }

8. 커밋해서 다시 올리면 페이지 위쪽 표시가 **실시간 연결됨**으로 바뀝니다.

### 보안 규칙 세 가지 중 고르기

| 방식 | 규칙 | 특징 |
| --- | --- | --- |
| 공개(가장 간단) | `".read": true, ".write": true` | 주소를 아는 사람은 쓸 수 있습니다. 두 사람만 쓰는 사무실이면 `rootPath`를 추측하기 어려운 값(예: `/office-8f3k2`)으로 바꿔 두세요. |
| 로그인 필요 | `".read": "auth != null", ".write": "auth != null"` | Firebase 인증 토큰이 필요합니다. `databaseAuth`에 넣되, 이 파일은 공개되므로 토큰을 공개 저장소에 두면 안 됩니다. |
| 읽기만 공개 | `".read": true, ".write": "auth != null"` | 화면은 누구나 보고, 쓰기는 토큰을 가진 비서만. |

쓰기 토큰을 꼭 써야 한다면 저장소를 **비공개**로 두고 Pages를 켜세요(무료 계정도 비공개 저장소 Pages 사용 가능).

---

## ② GitHub Pages

    cd work/joint-office
    git init -b main
    git add .
    git commit -m "피클 합동 비서실 첫 배포"
    gh repo create pickle-joint-office --public --source=. --remote=origin --push

    # Pages 켜기 (main 브랜치 루트)
    gh api -X POST repos/<계정>/pickle-joint-office/pages \
      -f 'source[branch]=main' -f 'source[path]=/'

첫 배포는 1~2분 걸립니다. 주소는 `https://<계정>.github.io/pickle-joint-office/` 입니다.
`gh api repos/<계정>/pickle-joint-office/pages/builds/latest` 로 상태를 확인할 수 있습니다.

---

## 확인 목록

- [ ] 페이지 위쪽 표시가 `실시간 연결됨`(또는 `데모 모드`)인가
- [ ] 오피스 맵에 두 캐릭터가 각자 작업실에 있고, 지도가 깨지지 않는가
- [ ] 작업을 하나 올리면 보드와 기록에 동시에 나타나는가
- [ ] 회의를 잡고 `회의 시작`을 누르면 두 캐릭터가 회의실로 오는가
- [ ] 창을 두 개 열고 한쪽에서 상태를 바꾸면 다른 쪽이 따라오는가(데모는 같은 브라우저, 실시간은 다른 기기까지)
- [ ] 휴대폰에서 열어 하단 탭과 카드가 겹치지 않는가
