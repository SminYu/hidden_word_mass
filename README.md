# 히든 워드 대전

[히든 워드](https://github.com/SminYu/hidden_word)를 여러 명(5~30명)이 함께 하는 실시간 대전판입니다.
모두가 같은 비밀 단어를 **문맥적·의미적 유사도**를 단서로 맞히고, 30초마다 공개되는 힌트와 정답 선착순으로 점수를 겨룹니다.

연결은 [CoastGuesser-Duel](https://github.com/SminYu/CoastGuesser-Duel)과 같은 방식입니다.
관리자(방장) 브라우저를 가운데 두고 참가자마다 **WebRTC DataChannel**로 직접 잇는 star topology이며, 별도 게임 서버가 없습니다.

## 게임 방식

- 관리자가 방을 만들고 **라운드 수**(이번 게임에서 맞힐 단어 개수)와 라운드 제한 시간을 정해 시작합니다.
- 참가자는 닉네임을 입력하고 **QR 코드** 또는 **6자리 방 코드**로 들어옵니다.
- 라운드마다 hidden_word의 **예비 무한 모드 세트 `inf3`**(1,000문제) 중 하나가 무작위로 나옵니다 (같은 관리자 브라우저에서는 1,000개를 다 낼 때까지 겹치지 않음).
  `inf3`의 정답은 hidden_word의 매일 문제·무한 모드(`inf`)·`inf2`와 정답·어근 묶음이 겹치지 않으므로, 혼자 하기에서 본 단어가 대전에 나오지 않습니다.
- 참가자는 기존 히든 워드처럼 자기가 넣은 단어의 유사도·순위만 봅니다. 다른 사람의 추측은 보이지 않습니다.
- **힌트 (+2점)**: 라운드 시작 후 30초마다, 지금까지 모든 참가자의 추측 중 정답에 가장 가까운 단어가 모두에게 공개되고, 그 단어를 넣은 사람이 +2점을 받습니다.
  - **직전 힌트보다 더 가까운 추측이 없으면** 그 회차는 힌트·점수 없이 넘어갑니다. 그래서 힌트는 늘 점점 정답에 가까워집니다.
  - 참가자 화면에서는 hidden_word처럼 힌트가 내 추측 표 안에 💡 줄로 들어갑니다 (제공자는 알림과 마우스 올림으로 표시).
  - 같은 단어를 여럿이 넣었으면 먼저 넣은 사람이 받습니다.
  - 정답의 파생어(🔥, 예: 정답 ‘가공’ ↔ ‘가공하다’)는 정답을 그대로 알려 주므로 힌트에서 뺍니다.
- **정답 (+10점)**: 가장 먼저 정답을 맞힌 사람이 +10점을 받고, 그 즉시 라운드가 끝나 정답이 공개됩니다.
  제한 시간이 끝나거나 관리자가 ‘라운드 종료’를 눌러도 끝납니다.
- 라운드가 끝날 때마다 점수(힌트 + 정답)를 집계해 순위를 모두에게 보여 주고, 관리자가 ‘다음 라운드’를 누르면 이어집니다.
  마지막 라운드 뒤에는 최종 순위가 나옵니다.
- 라운드가 끝난 뒤 다음 라운드 전까지는 단어를 넣어 순위를 확인할 수 있습니다 (점수에는 안 들어감).

### 화면

| 관리자 | 참가자 |
| --- | --- |
| 대기실: QR 코드·방 코드 안내, 참가자 목록(내보내기), 라운드 수·제한 시간 설정 | 닉네임 입력 → 대기실(참가자 목록) |
| 진행 중: 실시간 순위 (참가자별 가장 가까운 단어의 **순위만**, 단어는 숨김), 힌트 목록, 타이머·다음 힌트, 정답 보기(기본 숨김), 라운드 종료 | 진행 중: 입력창, 내 추측 표(유사도·순위, 힌트는 💡 줄로 함께), 타이머·다음 힌트 |
| 라운드 결과: 정답·뜻풀이, 점수 순위, 다음 라운드 / 새 게임 | 라운드 결과: 정답·뜻풀이, 점수 순위, 가까운 단어 1,000개 |

‘QR 크게’ 버튼은 프로젝터·TV에 띄우기 좋게 QR 코드를 크게 보여 줍니다 (게임 중 늦게 온 사람도 들어올 수 있음).

## 구조

```
관리자 브라우저 (심판)                         참가자 브라우저 ×N (최대 30)
  - words.json · inf3/NNNN.bin 로드 ─채점──┐      - 퍼즐 파일을 받지 않음 (정답을 알 수 없음)
  - 힌트 타이머·점수 집계                   ├─ WebRTC DataChannel (JSON 메시지)
  - 라운드 진행                            ┘      - 단어를 보내고 결과·힌트·점수를 받아 표시
          ▲                                              ▲
          └──── Firestore: 방 코드로 Offer/Answer 교환 ────┘ (연결할 때만)
```

- 채점은 관리자 브라우저만 합니다. 참가자는 퍼즐 파일을 받지 않으므로 개발자 도구로 정답을 볼 수 없습니다.
- 신호 교환은 trickle 없이 후보를 모두 모은 Offer/Answer를 한 번씩 주고받습니다. 연결된 뒤에는 Firestore 문서의 SDP를 지웁니다.
- 참가자가 새로 고침하거나 잠시 끊겨도 같은 탭에서 다시 연결하면 추측·점수가 이어집니다 (탭별 `sessionStorage`의 id·token).
  연결이 끊긴 참가자와 같은 닉네임으로 들어오면 그 자리를 이어받습니다 (기기를 바꾼 경우).
- **관리자 창을 닫거나 새로 고치면 방과 게임 기록이 사라집니다.**

| 파일 | 역할 |
| --- | --- |
| `site/index.html`, `style.css` | 한 페이지 (참가 화면 / `?admin` 관리자 화면) |
| `site/engine.js` | 퍼즐 엔진: 파일 해독·순위 계산·채점 (hidden_word `app.js`에서 분리) |
| `site/net.js` | WebRTC 연결, 신호 교환(Firestore / 수동 코드 / 시험용 BroadcastChannel), 큰 메시지 조각내기 |
| `site/host.js` | 관리자: 접속 관리·채점·30초 힌트·점수 집계·라운드 진행 |
| `site/player.js` | 참가자 화면 |
| `site/ui.js` | 공용 표시 (힌트·점수표·결과 카드·QR) |
| `site/firebase-config.js` | Firebase 웹 앱 설정 |
| `site/vendor/qrcode.js` | QR 코드 생성 (qrcode-generator, MIT) |
| `site/data/` | 퍼즐 데이터 (hidden_word에서 복사: 예비 세트 `inf3/`, `p/`, `words.json`, `config.json`) |
| `*.py`, `analysis/`, `vocab*.{xlsx,tsv}` | 유사도·퍼즐 생성 파이프라인 (hidden_word에서 복사) |

### 메시지 (DataChannel, JSON)

| 방향 | 종류 | 내용 |
| --- | --- | --- |
| 참가자 → 관리자 | `hello` | 닉네임, (다시 연결이면) pid·token |
| | `guess` | 단어 |
| 관리자 → 참가자 | `welcome` / `reject` | 참가 승인(현재 상태 포함) / 거절(닉네임 중복·정원 초과) |
| | `roster`, `lobby` | 참가자 목록, 대기실로 돌아감 |
| | `round` | 라운드 시작 (번호, 1·10·1000위 유사도, 제한 시간, 경과 시간) |
| | `res` / `err` | 내 추측 결과 (유사도·순위·파생어·정답) / 오류 |
| | `hint` / `nohint` | 힌트 (단어·유사도·순위·제공자) / 더 가까운 추측이 없어 이번 회차 건너뜀 |
| | `end`, `top` | 라운드 결과 (정답·뜻풀이·점수표), 가까운 단어 1,000개 |
| | `kicked`, `bye` | 내보냄, 방 닫힘 |

시간은 각 기기 시계 대신 관리자가 보낸 ‘경과 시간’으로 맞추므로 기기마다 시계가 달라도 타이머가 같습니다.
30초 힌트 회차(`hint`/`nohint`)마다 참가자 시계를 다시 맞추므로, 휴대폰 화면이 꺼졌다 켜져도 다음 회차에 바로잡힙니다.

## 실행

```powershell
python -m http.server 8000 --directory site
```

- 관리자: `http://localhost:8000/?admin` (또는 첫 화면의 ‘방 만들기 (관리자)’)
- 참가자: `http://localhost:8000/` 에서 닉네임·방 코드 입력, 또는 관리자 화면의 QR 코드·초대 링크

**한 컴퓨터에서 시험하기**: 주소에 `&signal=local`을 붙이면 Firestore 대신 같은 브라우저의 탭끼리 연결합니다
(`?admin&signal=local` 로 방을 만들고, 초대 링크를 다른 탭에서 열기). `&hintsec=5`를 관리자 주소에 붙이면 힌트 주기가 5초가 됩니다.

## Firebase (방 코드·QR 연결)

방 코드는 Cloud Firestore 문서 ID입니다. `site/firebase-config.js`에 Firebase 프로젝트 `hidden-word-mass`의 웹 앱 설정이 들어 있고,
컬렉션 `hwmRooms`에 연결 정보(Offer/Answer)를 잠깐 저장합니다. 게임 중 주고받는 메시지는 Firestore를 거치지 않습니다.
(Firestore를 쓸 수 없으면 관리자 화면에 ‘방을 만들지 못했습니다’가 나오고, 연결 코드를 직접 주고받는 수동 연결만 쓸 수 있습니다.)

**데이터베이스**: ID `(default)`, Native 모드. **보안 규칙** (Firestore Database → 규칙):

```text
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {

    // 방: hwmRooms/{6자리 방 코드}
    match /hwmRooms/{roomId} {
      allow get: if roomId.matches('^[0-9]{6}$');
      allow create: if roomId.matches('^[0-9]{6}$')
        && request.resource.data.game == 'hidden_word_mass';
      allow update: if roomId.matches('^[0-9]{6}$')
        && request.resource.data.game == resource.data.game;
      allow list, delete: if false;

      // 참가자 연결 정보: hwmRooms/{방 코드}/peers/{참가자 id}
      match /peers/{peerId} {
        allow get, list: if roomId.matches('^[0-9]{6}$');
        allow create: if peerId.matches('^[a-z0-9]{12}$')
          && exists(/databases/$(database)/documents/hwmRooms/$(roomId));
        allow update: if peerId.matches('^[a-z0-9]{12}$');
        allow delete: if false;
      }
    }
  }
}
```

- 방 목록 전체 조회는 막혀 있어 방 코드를 아는 사람만 들어올 수 있습니다. 관리자는 참가 요청을 받으려고 `peers` 목록을 읽습니다.
- 방 문서에는 `expiresAt`(만든 뒤 6시간)이 들어 있습니다. Firestore → TTL에서 컬렉션 그룹 `hwmRooms`, 필드 `expiresAt` 정책을 만들면 지난 방이 자동으로 지워집니다.
- 연결이 맺어지면 `peers` 문서의 SDP(주소 정보)는 지우고 닉네임만 남깁니다.
- 다른 Firebase 프로젝트를 쓰려면 `site/firebase-config.js`의 값을 그 프로젝트의 웹 앱 설정으로 바꾸고 위 규칙을 넣으세요.

## 한계

- STUN만 쓰고 TURN 서버는 없습니다. 대부분의 가정·모바일 망에서는 연결되지만, 일부 회사·학교망처럼 직접 연결이 막힌 곳에서는 연결되지 않을 수 있습니다.
  필요하면 `site/net.js`의 `RTC_CONFIG`에 TURN 서버를 추가하세요.
- 관리자 브라우저가 30명의 연결과 채점을 모두 맡습니다. 관리자 기기는 노트북·PC를 권장하며, 화면을 끄거나 탭을 백그라운드로 오래 두면 타이머가 늦어질 수 있습니다.
- 방 코드를 아는 사람은 누구나 들어올 수 있습니다. 관리자가 대기실에서 내보낼 수 있습니다.

## 단어와 유사도

| 항목 | 내용 |
| --- | --- |
| 어휘 | 국립국어원 국어 기초 어휘 4만 개 (`vocab.xlsx`, 37,720개 표기) + 한국어기초사전 추가분 (`vocab_krdict.tsv`, 13,660개 표기) → 입력 가능 표제어 51,380개 |
| 한국어기초사전 병합 | 구분 '단어'·순한글 표제어만 (부표제어·구·문법 표현·어간/접사 표기·조사 제외). 기초 어휘에 이미 있는 표기는 기초 어휘를 따름. 추가분은 추측어로만 쓰이고 정답 후보에서는 빠짐 |
| 정답 품사 | 명사 70% · 동사 15% · 형용사 10% · 부사 5% (20일 묶음마다 14·3·2·1개를 섞어 배치) |
| 정답 등급 | 1~3등급 85% · 4등급 15% (20일 묶음마다 17·3개를 섞어 배치) |
| 정답 후보 | 1~4등급 · 일반어 · 2글자 이상 · 뜻풀이가 ‘준말’ 같은 참조뿐인 말 제외 → 10위 유사도가 명사 하위 20% 기준선 미만이면 제외 (이웃이 빈약해 단서가 부족한 단어) |
| 합성어 제외 | 두 기초 어휘로 쪼개지고 단어와 두 부분의 유사도가 모두 0.40 이상인 단순 결합어 (국어사전, 김치찌개, 공놀이하다 등 775개). 주사위(주+사위)처럼 우연히 쪼개지는 말은 남음 |
| 품사별 조건 | 명사: 파생형(~하다·~스럽다 등) 제외 / 동사·형용사: ~하다 허용, 피동·사동(~되다·~시키다) 제외 / 부사: 의성어·의태어 제외 / 명사 외: 다른 품사로도 쓰이는 말(요리·멀다) 제외 |
| 임베딩 | `gemini-embedding-2`, 3072차원, 접두어 `task: sentence similarity \| query: ` |
| 구성 | 단어 임베딩(W)과 뜻풀이 임베딩(D, 그 뜻의 모든 풀이 「1」「2」…를 이어 붙임)을 각각 평균 빼기·정규화 후 `0.5·W + 0.5·D` |
| 정답 쪽 예문 | 정답 벡터만 `0.4·W + 0.4·D + 0.2·E`. E = 한국어기초사전 용례 임베딩(정답 단어는 ○로 가림, `vocab_examples.tsv`, 정답 후보 15,490개). 추측어 쪽은 그대로 `0.5·W + 0.5·D` |
| 공기(共起) | 함께 쓰이는 말을 끌어올림: 점수 = 의미 + 0.5·공기′·(1 − 의미). 공기′ = 정규화한 NPMI(0.48 이상 = 1), 정답은 어근 묶음(간파+간파하다)으로 셈. 말뭉치 = 한국어기초사전 용례 63만 문장 + FineWeb-2 한국어 무작위 표본 약 2%(row group 1,400개, 4,309만 문장; `make_cooc.py`). 공기가 0인 단어는 의미 점수 그대로 |
| 동형어 | 뜻(행)마다 벡터를 두고, 입력 단어 점수는 그 단어의 뜻들 중 최댓값 |

조합 선택 근거(동의어·상호참조·전문 분야 순도·글자 겹침 비율 평가)는 `postprocess.py`로 재현할 수 있습니다.
`word0.5+defall/center`는 단어만 쓸 때보다 의미 정확도가 높고(참조 쌍 순위 중앙값 27위 → 4위, 동의어 10위 안 81% → 94%),
철자만 같은 이웃(‘민족’ → 민족성·민족사…)이 줄어듭니다(글자 겹침 0.55 → 0.48).
첫 번째 뜻만 쓰던 이전 구성(`0.4·단어 + 0.6·첫 뜻`)보다 다의어의 여러 뜻이 고르게 반영됩니다
(‘희곡’: 소설 261위 → 112위, 문학 83위 → 48위, 작품 286위 → 49위).
정답 쪽에 가린 예문을 0.2 섞으면 같은 의미 범주 이웃이 늘고(0.399 → 0.408) 글자 겹침이 줄며(0.632 → 0.619),
동의어 적중은 거의 같습니다(0.901 → 0.895). 예문을 가리지 않으면 글자 겹침이 오히려 늘고, 0.3을 넘기면 상위 유사도가 떨어집니다.
공기를 섞으면 함께 쓰이는 단어 쌍(라면-끓이다, 과녁-화살 등 103쌍)의 순위 중앙값이 170위 → 20위로 오르고,
유의어 10위 안 비율은 89% → 88%로 거의 그대로이며, 표시 유사도 범위(1위 평균 80 안팎)도 유지됩니다.
'라면' → 스프 71위→8위, 끓이다 885위→18위 / '그나마' → 다행 709위→8위 / '희곡' → 소설 142위→11위.

## 퍼즐 다시 만들기

`site/data/`는 [hidden_word](https://github.com/SminYu/hidden_word)와 같은 아래 과정으로 만들어집니다. 지금 데이터는 hidden_word의 것을 그대로 복사한 것입니다. 임베딩 원본(`cache/`, 약 1GB)은 저장소에 넣지 않습니다.

```powershell
pip install -r requirements.txt
$env:GEMINI_API_KEY="발급받은키"            # macOS/Linux: export GEMINI_API_KEY=...
python make_embeddings.py --test           # 키·모델 확인 (단어 6개)
python merge_krdict.py 1_*.xls 2_*.xls 3_*.xls   # (선택) 한국어기초사전 추가분 → vocab_krdict.tsv (pip install xlrd)
python make_embeddings.py                  # word + defall 임베딩, Batch API (약 40~60분, $0.4 미만)
python make_examples.py 1_*.xls 2_*.xls 3_*.xls  # 정답 후보 용례 → vocab_examples.tsv (저장소에 있음)
python make_embeddings.py --variants example     # 용례 임베딩 (약 2.7M 토큰, 약 25분)
python make_cooc.py krdict 1_*.xls 2_*.xls 3_*.xls   # 공기 통계: 기초사전 용례 (pip install kiwipiepy scipy)
python make_cooc.py fineweb --row-groups 1400    # 공기 통계: FineWeb-2 한국어 표본 (row group 1개 ≈ 문서 1,000개)
python build_puzzles.py --count 365 --start 2026-12-10
```

- `make_embeddings.py`는 끊겨도 다시 실행하면 끝난 조각부터 이어서 합니다.
  Batch 작업은 Tier 1의 모델당 동시 처리 토큰 한도(50만)에 맞춰 조각으로 나눠 순서대로 제출합니다.
  `--mode sync`로 Batch 없이 바로 호출할 수도 있습니다 (요금 2배, 더 빠름).
- 단어만 추가했을 때는 `make_embeddings.py`가 새 단어만 임베딩하고,
  `python build_puzzles.py --keep-answers`로 기존 정답·날짜는 그대로 두고 점수만 다시 계산합니다.
- `build_puzzles.py`는 같은 `--seed`면 순서가 같으므로, `--count`만 늘리면 기존 문제는 그대로 두고 뒤에 이어 붙입니다.
- 평가용 임베딩까지 만들려면 `python make_embeddings.py --variants word def defonly defall` 후 `python postprocess.py`.

- 대전은 예비 세트 `site/data/inf3/`(1,000문제, 키스트림 번호 = 문제 번호 + 3,000,000)만 씁니다.
  출제 세트는 `site/host.js`의 `PUZZLE_SET`(기본 `"inf3"`)으로 정하며, `config.json`의 `inf` 또는 `spare`(`inf2`, `inf3` …)에 있는 이름이면 됩니다.
- 예비 세트는 `python build_puzzles.py --keep-answers --spare-sets 2`로 만듭니다 (`inf2/`, `inf3/`). 각 세트는 매일 문제·무한 모드·다른 예비 세트와
  정답·어근 묶음이 겹치지 않으며, 이후 `--keep-answers` 재생성 때는 `config.json`의 `spare`를 보고 정답을 유지합니다.
- `--keep-answers`는 `site/data/`의 기존 세트(`p/`, `inf/`, `inf2/`, `inf3/`)에서 정답을 읽습니다. 이 저장소에는 배포에 필요한 `inf3/`와
  `p/`만 있으므로, 정답을 유지한 채 다시 만들려면 hidden_word의 `site/data/inf/`, `inf2/`를 먼저 복사해 오세요.
- 퍼즐 파일 형식(`GKP1` 헤더, XOR 키스트림, `INF_KEY`)을 바꾸면 `site/engine.js`도 같이 고쳐야 합니다.

## 분석·평가 스크립트 (`analysis/`)

임베딩(`cache/<모델>/`)과 공기 통계(`cache/cooc/`)가 있어야 합니다. 게임 점수는 `build_puzzles.py`와 같은 함수로 계산합니다.

```powershell
python analysis/similar.py 참기름 --top 50        # 최종 유사도 상위 N (의미 · 공기′ · 의미만 순위 함께)
python analysis/cooc_top.py 간파 --top 20         # 공기(함께 쓰이는 말) 상위 N, 함께 나온 문장 수
python analysis/cooc_norm.py                      # 공기 정규화 기준(--cooc-norm) 구하기
python analysis/eval_cooc.py                      # 공기 결합식 평가 (analysis/cooc_gold.txt 공기쌍 · 유의어 · 점수 분포)
python analysis/eval_examples.py --krdict 1_*.xls 2_*.xls 3_*.xls   # 정답 쪽 예문 가중치 평가
python analysis/compounds.py                      # 합성어 제외 목록 → excluded_compounds.txt
python analysis/check_puzzles.py --show 1 2 3     # 만든 퍼즐의 정답·상위 단어 확인 (--compare 예전사본 으로 정답 유지 확인)
python analysis/corpus_size.py krdict 1_*.xls 2_*.xls 3_*.xls       # 말뭉치 크기 (fineweb: 원문을 지우기 전)
```

## 라이선스·출처

**코드**(`*.py`, `analysis/*.py`, `site/` 의 HTML·CSS·JS)는 [MIT 라이선스](LICENSE)입니다. `site/vendor/qrcode.js`는 Kazuhiko Arase의 [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) (MIT)입니다.
아래 **데이터**는 MIT가 아니라 각 원 자료의 이용 조건을 따릅니다.

| 파일 | 원 자료 | 라이선스 |
| --- | --- | --- |
| `vocab.xlsx` | 국립국어원, 「2023년 국어 기초 어휘 선정 및 어휘 등급화 연구」(연구책임자 김한샘) 첨부 「국어 기초 어휘 선정 및 어휘 등급화 목록 전체」 ([자료 페이지](https://www.korean.go.kr/front/reportData/reportDataView.do?mn_id=207&report_seq=1160)) | [공공누리 제1유형](https://www.kogl.or.kr/info/licenseType1.do) (출처 표시) |
| `vocab_krdict.tsv` (뜻풀이), `vocab_examples.tsv` (용례) | 국립국어원 「[한국어기초사전](https://krdict.korean.go.kr)」 전체 내려받기 | [CC BY-SA 2.0 KR](https://creativecommons.org/licenses/by-sa/2.0/kr/) |
| `site/data/` (퍼즐 파일, 표제어 목록) | 위 두 자료의 표제어·뜻풀이 + 아래 임베딩·공기 통계로 계산한 점수 | [CC BY-SA 2.0 KR](https://creativecommons.org/licenses/by-sa/2.0/kr/) (한국어기초사전 내용이 들어 있어 동일조건 적용) |
| `analysis/cooc_gold.txt` | 직접 고른 평가용 단어 쌍 | MIT (코드와 같음) |

`site/data/`와 `vocab_krdict.tsv`·`vocab_examples.tsv`를 다시 배포하거나 고쳐 쓸 때는
출처(국립국어원 한국어기초사전, 국어 기초 어휘 목록)를 밝히고 같은 CC BY-SA 2.0 KR 조건으로 배포해야 합니다.

**저장소에 넣지 않았지만 점수 계산에 쓴 자료·서비스**

| 자료 | 쓰임 | 라이선스·약관 |
| --- | --- | --- |
| Hugging Face 「[FineWeb-2](https://huggingface.co/datasets/HuggingFaceFW/fineweb-2)」 한국어(kor_Hang) 약 2% 표본 | 문맥적 유사도(공기 통계). 원문은 배포하지 않고 통계만 사용 | [ODC-By 1.0](https://opendatacommons.org/licenses/by/1-0/), [Common Crawl 이용약관](https://commoncrawl.org/terms-of-use) 적용 |
| 국립국어원 「한국어기초사전」 용례 | 문맥적 유사도(공기 통계) | CC BY-SA 2.0 KR |
| Google [Gemini API](https://ai.google.dev/) `gemini-embedding-2` | 의미적 유사도(임베딩). API 키는 저장소에 없음 | [Gemini API 추가 서비스 약관](https://ai.google.dev/gemini-api/terms) |

**사용한 라이브러리** (설치해서 쓰며 저장소에 포함하지 않음)

| 라이브러리 | 쓰임 | 라이선스 |
| --- | --- | --- |
| [google-genai](https://github.com/googleapis/python-genai) | Gemini API 호출 | Apache-2.0 |
| [Kiwi (kiwipiepy)](https://github.com/bab2min/kiwipiepy) | 형태소 분석(공기 통계) | Apache-2.0 |
| [NumPy](https://numpy.org/) · [SciPy](https://scipy.org/) | 벡터·희소 행렬 계산 | BSD-3-Clause (NumPy 일부 구성요소는 0BSD·MIT·Zlib·CC0) |
| [pyarrow](https://arrow.apache.org/) · [huggingface_hub](https://github.com/huggingface/huggingface_hub) | FineWeb-2 내려받기 | Apache-2.0 |
| [openpyxl](https://openpyxl.readthedocs.io/) · [xlrd](https://github.com/python-excel/xlrd) | 엑셀 읽기 | MIT · BSD |

게임 방식은 David Turner의 [Semantle](https://semantle.com)과 그 한국어판 [꼬맨틀](https://semantle-ko.newsjel.ly)에서 영감을 받았습니다.
두 프로젝트의 코드(GPL-3.0)는 쓰지 않았고, 이 저장소의 코드는 새로 작성했습니다.
