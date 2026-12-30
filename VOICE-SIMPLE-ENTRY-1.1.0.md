# iOS 1.1.0 — cập nhật trên Git master nhận ngày 15/10/2026

Nền: file `kowvoice-master (1).zip` vừa tải từ `git.mieusoft.com/phuocntb/kowvoice`, iOS 1.0.9/build 8. Đây là bản cập nhật source, chưa ký IPA và chưa upload TestFlight.

## Thay đổi

- Người chơi nhập Alderon ID, kết nối để nghe qua `/api/auth/join`; không cần OTP.
- Lưu ID/phiên và tự thử kết nối khi mở app. Giữ bộ phục hồi kết nối của 1.0.9.
- Kết nối nghe không xin quyền hoặc mở microphone. Chỉ xin quyền khi bấm bật mic; từ chối vẫn giữ phòng nghe.
- Quản trị voice dùng nút xác minh riêng; ID đơn giản không cấp quyền quản trị.
- Giữ moderation, dữ liệu vị trí mới, native guard và phòng S1/S2.

Giữ nguyên byte-for-byte `background.js`, `build-ipa.sh`, `index.js`, `eas.json`, lockfile, assets và toàn bộ plugins. Trong `app.json` chỉ đổi version sang 1.1.0, giữ bundle ID, build number 8, splash và plugins của bên build. Script build có sẵn tăng build number; bên build phải đối chiếu build number đã sử dụng trên App Store Connect.

## Đưa lên Git

Giải nén gói **Git Update**. Copy những file/thư mục bên trong vào root clone của repo, giữ đúng đường dẫn `scripts/` và `tests/`; không upload ZIP như một file source, không tạo folder bao ngoài. Không thay `keys/`, không xóa file của bên build. Nếu branch đã có commit mới sau ZIP nền, đối chiếu trước khi áp dụng.

Commit đề xuất: `Update iOS to 1.1.0: listen-only entry and microphone permission on demand`.

## Bên dịch vụ build

Triển khai backend hỗ trợ `/api/auth/join` trước khi phát hành client. Trong root repo:

```sh
pnpm install --frozen-lockfile
pnpm run verify
pnpm test
pnpm run lint
pnpm run typecheck
bash build-ipa.sh
```

Lần build này không dùng `--no-clean` và không cần `--bump-version`. Giữ tài khoản/ký hiện có; không commit chứng chỉ/khóa. Build/ký, upload TestFlight và thử âm thanh/background iPhone thật vẫn do bên dịch vụ thực hiện; kiểm thử JS không chứng minh âm thanh native hoạt động.
