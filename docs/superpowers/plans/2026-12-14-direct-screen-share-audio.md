# 화면 공유 즉시 시작과 오디오 연결 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal** — 창 선택 직후 영상 송출을 시작하고 무음 초기화 중에도 오디오를 준비한다.

**Architecture** — 데스크톱 캡처는 영상 스트림과 선택한 앱의 오디오 준비 Promise를 반환한다. 송출 세션은 영상부터 게시하고 같은 세션에서 오디오를 연결한다.

**Tech Stack** — React, TypeScript, Electron, LiveKit, Swift, ScreenCaptureKit

**Spec** — `docs/superpowers/specs/2026-12-14-direct-screen-share-audio-design.md`

## 제약

- 웹은 브라우저가 제공한 탭 오디오를 연결한다. 범위를 확인할 수 없는 창과 전체 화면은 영상만 공유한다.
- 이미 배포된 데스크톱 앱은 기존 브리지로 동작할 수 있다.

## 검증 항목

- 앱이 조용해도 오디오 트랙이 이미 연결되어야 한다.
- 오디오 준비가 지연되어도 영상 프레임이 수신되어야 한다.
- 준비 중 공유를 취소하면 나중에 들어온 트랙을 종료해야 한다.
- 오디오 준비나 게시가 실패해도 영상 송출은 유지되어야 한다.
- 웹 창 오디오와 시스템 오디오는 게시되지 않아야 한다.

## 1. 영상과 비동기 오디오 연결

- [x] `tests/capture.test.ts`에 오디오 준비 전 영상 게시, 조용한 탭 오디오 연결, 준비 중 취소, 오디오 게시 실패 후 영상 생존을 검증한다.
- [x] `src/capture.ts`의 `publishCapture`가 영상 게시 완료 후 `Capture`를 반환하고, `Capture.audio`의 Promise가 오디오 트랙과 상태를 전달하게 한다.
- [x] `src/main.tsx`에서 새 데스크톱 API를 사용하고 일반 브라우저와 기존 앱의 캡처 경로를 유지한다. `src/WindowCheck.tsx`와 해당 스타일을 제거하고 상태 UI를 연결한다.
- [x] `node --test tests/capture.test.ts`와 빌드가 통과하는지 확인한다.

## 2. 데스크톱 캡처와 통합 검증

- [x] `desktop/preload.cjs`에서 선택한 창 영상과 네이티브 오디오 준비 Promise를 함께 반환하는 `hnnshareCapture`를 내보낸다. 이전 UI가 사용하는 캡처 진입점도 유지한다.
- [x] `desktop/audio/CaptureMac.swift`에서 `SCStream.startCapture()`가 성공하면 `READY`를 보낸다. 실제 오디오 버퍼의 형식 검증은 출력 전에 실행한다.
- [x] `tests/room.mjs`와 `desktop/tests/public-smoke.mjs`에서 무음 상태로 시청을 시작한 뒤 같은 트랙으로 소리가 들어오는지 검증한다.
- [x] 전체 테스트와 Windows 데스크톱 패키징을 확인하고 Mac 실기기 검증 범위를 기록한다.

## 검증 결과

- 새 Windows 앱과 웹 시청자를 로컬 HTTPS에서 연결했다. 무음으로 시작한 뒤 같은 트랙에서 선택한 창의 소리만 확인했다.
- 리뷰에서 발견한 창 선택 버튼 표기와 Web Audio 초기화 실패 경로를 수정했다. 초기화 오류를 주입해 영상 공유가 유지되는 것을 확인했다. 오디오 준비 중 중지하면 해당 요청의 캡처 프로세스가 종료된다.
- Mac의 네이티브 빌드와 실제 기기 검증은 macOS 환경에서 진행해야 한다.
