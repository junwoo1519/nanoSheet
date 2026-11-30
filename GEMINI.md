# nanoSheet Architecture & Agent Harness Rules

본 프로젝트(`nanoSheet`)는 의존성 제로(Zero-dependency)의 순수 TypeScript 기반 초경량 UI 시트 및 피벗(Pivot) 통합 라이브러리입니다.
모든 개발 및 에이전트 작업은 아래의 불변 규칙과 완료 기준을 반드시 준수해야 합니다.

---

## 1. 아키텍처 불변식 1 — Headless 순수성
- `src/core/` 내부의 모든 파일은 브라우저 DOM API(`window`, `document`, `HTMLElement`, `Node`, `Element`, `requestAnimationFrame`, `CustomEvent` 등)를 **절대 참조하지 말 것**.
- `src/core/`는 Node.js, Web Worker, SSR, 브라우저 등 어떤 JS 런타임에서도 독립적으로 실행 가능한 순수 연산/상태 엔진으로 유지한다.

## 2. 아키텍처 불변식 2 — 단방향 의존성 및 중복 번들 방지
- 의존성 방향은 반드시 단방향으로 유지한다:
  - `src/types/` → (의존성 없음)
  - `src/core/` → `src/types/`만 참조 가능
  - `src/renderer/` → `src/types/`, `src/core/` 참조 가능
  - `src/plugins/` (향후 추가) → `src/types/` 및 코어 타입만 참조 가능
- `src/core/`는 `src/renderer/`나 `src/plugins/`를 **절대 import 하지 말 것**.
- 향후 추가될 `src/plugins/`는 코어(`src/core/`)의 런타임 코드를 직접 import 하지 않고, **오직 `import type`으로 타입만 참조**하며 코어/렌더러 인스턴스는 생성자 또는 함수를 통해 **의존성 주입(DI)** 받을 것.

## 3. 용량 예산 (Bundle Size Budget)
- 외부 런타임 의존성(`dependencies`)은 **0개(Zero-dependency)**를 유지한다.
- 코어 번들(`dist/index.js`)은 **gzip 압축 기준 20KB 이하**를 유지할 것.
- 향후 추가될 플러그인(`dist/plugins/*/index.js`)은 각 **gzip 압축 기준 10KB 이하**를 유지할 것.
- 용량 예산은 `npm run check:size` (`scripts/check-size.mjs`)로 자동 검증된다.

## 4. 완료 기준 (Definition of Done)
- 모든 코드 변경 및 기능 구현 작업 후 반드시 아래 명령을 실행해 **전체 통과**를 확인할 것:
  ```bash
  npm run verify
  ```
- `npm run verify`는 다음 4단계를 순차 실행한다:
  1. `npm run typecheck` (`tsc --noEmit`)
  2. `npm run test` (`vitest run` — 코어, DOM 렌더러 jsdom, 아키텍처 정적 검사 포함)
  3. `npm run build` (`tsup` 멀티 엔트리 빌드)
  4. `npm run check:size` (gzip 번들 용량 예산 검증)
