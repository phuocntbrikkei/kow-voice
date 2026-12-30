# Cập nhật repo của bên build

Không upload KOW-Voice.zip cũ và không upload nguyên file ZIP như một file source.
KOW-Voice-Git-Update-1.0.8.zip chứa các file cần thêm/thay, với đúng đường dẫn.
Không xóa các file đang có của bên build. Không đụng keys/ hoặc cấu hình ký cá nhân.

Nếu dùng giao diện web: giải nén ZIP cập nhật trên máy. Mỗi file phải nằm đúng
đường dẫn tương đối như trong ZIP. Nếu giao diện không giữ thư mục khi kéo thả,
không commit các file bị dồn vào thư mục gốc. Dùng clone Git hoặc nhờ bên build
giải nén vào clone, xem git diff, commit và push. ZIP đầy đủ là bản đối chiếu,
không phải lý do tạo một repository mới hoặc xóa lịch sử Git cũ.

8 file cũ được cập nhật: App.js, app.json, eas.json, eslint.config.cjs,
package.json, pnpm-lock.yaml, tsconfig.json, voice-core.mjs.
Các file mới gồm phần native iOS, plugin kiểm tra, kiểm thử, metadata và tài liệu.
background.js và plugins/with-ios-scene.cjs của bên build được giữ nguyên.

Thông điệp commit đề xuất:
Merge iOS voice safety with existing builder scene and callback fixes

Gửi bên build: chạy pnpm install --frozen-lockfile trước, rồi bash build-ipa.sh
không dùng --no-clean ở lần đầu. Cần kiểm tra native và iPhone thật trên iOS 26/27.
Source này KHÔNG được xác nhận mic nền liên tục trên thiết bị thật.
