import ReplayKit
import SwiftUI

@main
struct HNNShareApp: App {
    var body: some Scene {
        WindowGroup { SenderView() }
    }
}

private struct SenderView: View {
    @Environment(\.scenePhase) private var scenePhase
    @StateObject private var sender = SenderModel()

    var body: some View {
        NavigationStack {
            Form {
                if let room = sender.room {
                    Section("연결할 방") {
                        Text(room.title)
                        LabeledContent("닉네임", value: sender.name)
                    }
                    broadcastControls
                } else {
                    Section("참여할 방") {
                        TextField("초대 링크 또는 방 코드", text: $sender.invite)
                            .textContentType(.URL)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                        TextField("닉네임", text: $sender.name)
                            .textContentType(.nickname)
                    }
                    Section {
                        if sender.isPreparing {
                            ProgressView("방을 확인하는 중…")
                        } else {
                            Button("방 확인") { Task { await sender.prepare() } }
                                .disabled(sender.invite.isEmpty || sender.name.isEmpty)
                        }
                    }
                }

                if let message = sender.message {
                    Section { Text(message).foregroundStyle(.secondary) }
                }
            }
            .navigationTitle("HNNShare")
        }
        .task(id: scenePhase) {
            guard scenePhase == .active else { return }
            while !Task.isCancelled {
                sender.refresh()
                try? await Task.sleep(for: .milliseconds(500))
            }
        }
    }

    @ViewBuilder private var broadcastControls: some View {
        Section {
            if let phase = sender.phase {
                HStack {
                    if phase == .sharing {
                        Label("화면 공유 중", systemImage: "dot.radiowaves.left.and.right")
                    } else {
                        ProgressView(phase == .connecting ? "방에 연결하는 중…" : "다시 연결하는 중…")
                    }
                    Spacer()
                    BroadcastPicker(label: "화면 공유 중지")
                        .frame(width: 48, height: 48)
                }
            } else if sender.isReady {
                HStack {
                    Text("화면 공유 시작")
                    Spacer()
                    BroadcastPicker(label: "화면 공유 시작")
                        .frame(width: 48, height: 48)
                }
            } else {
                Button("공유 다시 준비") { sender.arm() }
            }
        } footer: {
            if sender.phase != nil {
                Text("다른 앱으로 이동해도 화면을 계속 공유해요. 공유를 끝내려면 방송 메뉴 또는 제어 센터에서 중지를 선택하세요.")
            } else if sender.isReady {
                Text("오른쪽 버튼을 누르고 ‘방송 시작’을 선택하세요. 화면 영상만 공유돼요.")
            }
        }

        if sender.phase == nil {
            Section { Button("방 나가기", role: .destructive) { sender.leave() } }
        }
    }
}

private struct BroadcastPicker: UIViewRepresentable {
    let label: String

    func makeUIView(context: Context) -> RPSystemBroadcastPickerView {
        let picker = RPSystemBroadcastPickerView(frame: .zero)
        picker.preferredExtension = BroadcastSession.extensionID
        picker.showsMicrophoneButton = false
        return picker
    }

    func updateUIView(_ picker: RPSystemBroadcastPickerView, context: Context) {
        picker.accessibilityLabel = label
    }
}
