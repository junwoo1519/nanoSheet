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
  - `src/plugins/` (바닐라 플러그인) → `src/types/` 및 코어 타입만 참조 가능
  - `src/plugins/react/` (React 래퍼 플러그인) → `package.json`의 공개 패키지 서브패스(`nanosheet`, `nanosheet/configurator`, `nanosheet/exporter`) 및 `react`만 참조 가능
- `src/core/`는 `src/renderer/`나 `src/plugins/`를 **절대 import 하지 말 것**.
- 바닐라 플러그인(`src/plugins/configurator`, `src/plugins/exporter` 등)은 코어(`src/core/`)의 런타임 코드를 직접 import 하지 않고, **오직 `import type`으로 타입만 참조**하며 코어/렌더러 인스턴스는 생성자 또는 함수를 통해 **의존성 주입(DI)** 받을 것.

## 3. 아키텍처 불변식 3 — React 래퍼 플러그인 및 Next.js App Router 호환성
- `src/plugins/react/` 내부 파일은 `../../core/*`, `../../renderer/*`, `../../types/*` 같은 내부 상대 경로를 직접 import 하지 않고, 반드시 `package.json`의 공개 서브패스(`nanosheet`, `nanosheet/configurator`, `nanosheet/exporter`)를 통해서만 import 할 것.
- `react`와 `react-dom`은 `package.json`의 선택적 `peerDependencies`(`peerDependenciesMeta`에 `optional: true`)로만 유지하며, 런타임 `dependencies`에 추가하지 말 것.
- `tsup.config.ts`에서 React 플러그인 빌드(`dist/plugins/react/index.js`)는 순수 바닐라 번들과 분리하여 빌드하고, 최상단에 `"use client";` 배너를 유지하며 `react`, `react-dom`, `react/jsx-runtime`, `nanosheet`, `nanosheet/configurator`, `nanosheet/exporter`를 `external` 처리할 것.
- 모든 DOM 렌더러 생성·조작은 `useEffect` 내부에서만 수행하고(SSR 안전), cleanup에서 반드시 `destroy()`를 호출해 React Strict Mode 이중 마운트 및 메모리 누수를 방지할 것.

## 4. 용량 예산 (Bundle Size Budget)
- 외부 런타임 의존성(`dependencies`)은 **0개(Zero-dependency)**를 유지한다.
- 코어 번들(`dist/index.js`)은 **gzip 압축 기준 20KB 이하**를 유지할 것.
- 모든 플러그인(`dist/plugins/*/index.js`, `dist/plugins/react/index.js` 포함)은 각 **gzip 압축 기준 10KB 이하**를 유지할 것.
- 용량 예산은 `npm run check:size` (`scripts/check-size.mjs`)로 자동 검증된다.

## 5. 완료 기준 (Definition of Done)
- 모든 코드 변경 및 기능 구현 작업 후 반드시 아래 명령을 실행해 **전체 통과**를 확인할 것:
  ```bash
  npm run verify
  ```
- `npm run verify`는 다음 4단계를 순차 실행한다:
  1. `npm run typecheck` (`tsc --noEmit`)
  2. `npm run test` (`vitest run` — 코어, DOM 렌더러 jsdom, 플러그인/React Strict Mode, 아키텍처 정적 검사 포함)
  3. `npm run build` (`tsup` 멀티 엔트리 빌드)
  4. `npm run check:size` (gzip 번들 용량 예산 검증)
