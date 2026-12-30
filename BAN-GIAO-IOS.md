# KOW Voice — bàn giao mã nguồn build IPA và TestFlight

Ngày đóng gói: 29/09/2026. Đây là **mã nguồn**, không phải IPA đã build.
Đề nghị bên nhận thực hiện: build iOS cho iPhone thật, ký bằng tài khoản Apple
Developer hợp lệ, đưa lên App Store Connect/TestFlight và gửi lại link test.
Chủ dự án chưa có tài khoản Expo/Apple Developer; cần thống nhất tài khoản sở hữu
và quyền quản lý ứng dụng trước khi tạo dự án hoặc phát hành.

## Thông tin kỹ thuật

- Tên: KOW Voice. Bundle ID dự kiến: `vn.kow.voice` (bên ký kiểm tra khả dụng).
- Phiên bản nguồn: 1.0.7; iOS buildNumber ban đầu: 1. EAS có autoIncrement.
- Expo SDK 57, React Native 0.86.3, LiveKit; chi tiết khóa trong pnpm-lock.yaml.
- Node 22.13.x trở lên theo Expo 57; máy chuẩn bị dùng pnpm 11.25.0.
- iOS tối thiểu theo Expo 57: 16.4; chọn môi trường Xcode phù hợp SDK 57
  (tài liệu hiện tại liệt kê Xcode 26.4+).
- Endpoint công khai: https://voice.mugiaitri.biz (đã nằm trong App.js).
- Không cần quyền SSH/VPS, khóa LiveKit server hay API secret để build app.
- Client nhận token khi người chơi xác minh Alderon ID qua server game.
  Không hardcode token, không bỏ xác minh hay giới hạn khoảng cách để demo.

## Cài và kiểm tra mã

Chạy trong thư mục chứa package.json sau khi giải nén:

```sh
pnpm install --frozen-lockfile
pnpm exec tsc --noEmit
pnpm exec eslint App.js background.js voice-core.mjs index.js
pnpm exec expo config --type public
```

Không nâng đồng loạt dependencies hoặc thay lockfile để xử lý lỗi build.
Nếu có lỗi, gửi lại log đã che thông tin nhạy cảm để phối hợp sửa.
Không dùng Expo Go để kết luận mic hoạt động: app có native WebRTC.

## Build và đưa TestFlight bằng EAS (đề xuất)

Bên nhận tự đăng nhập tài khoản của mình; không gửi mật khẩu hoặc OTP cho bên khác.

```sh
npx eas-cli@latest login
npx eas-cli@latest init
npx eas-cli@latest build --platform ios --profile ios-testflight
```

`init` cần liên kết đúng chủ sở hữu; file giao chưa có EAS projectId/owner/Apple Team.
Xác nhận Bundle ID với chủ dự án nếu cần thay đổi. EAS tạo native iOS từ config
plugins; thư mục ios và android không có trong gói là có chủ ý.

Sau khi build thành công, kiểm tra đúng bản rồi submit theo build ID cụ thể:

```sh
npx eas-cli@latest submit --platform ios --profile ios-testflight --id BUILD_ID
```

Thay BUILD_ID bằng ID bản vừa kiểm tra. Cấu hình App Store Connect app/ascAppId
theo tài khoản bên nhận. Hoàn thiện metadata, thông tin test/review, privacy và
khai báo mã hóa dựa trên chức năng thực tế, không tự khai miễn trừ khi chưa xác minh.
Việc Apple chấp nhận bản test không được bảo đảm chỉ bởi build thành công.

Nếu build trực tiếp bằng Mac/Xcode: dùng `pnpm exec expo prebuild --platform ios`
để tạo native project rồi mở workspace sau khi cài CocoaPods, chọn team ký,
Archive bản Release cho thiết bị iOS thật và phân phối qua App Store Connect.
**Không dùng `pnpm run prebuild`: script hiện có dành cho Android.**
Không xuất bản Simulator hoặc Ad Hoc rồi coi đó là bản TestFlight.

## Những điểm cần giữ nguyên

- Mic iOS được xin quyền qua react-native-permissions và plugin Microphone.
- UIBackgroundModes chỉ có audio; không triển khai PushKit/CallKit/cuộc gọi đến.
- registerGlobals của LiveKit đã thiết lập quản lý audio native iOS.
- Không tự bật mic sau lỗi, không phát âm thanh im lặng để lách chạy nền.
- Bản iOS không có bong bóng nổi trên game như Android.
- Plugin và Java Android được giữ vì app.json tham chiếu tới plugin này;
  không phải mã backend và không tạo dịch vụ Android trên iOS.
- Giữ LICENSE có sẵn và giấy phép dependencies. Không tự đổi quyền sở hữu mã.

## Kiểm thử bắt buộc trên iPhone thật

Chủ server phối hợp cung cấp người chơi/ID test hợp lệ; không cần tài khoản BQT.

1. Cài qua TestFlight, xin quyền mic (cả cho phép và từ chối rồi cấp lại).
2. Xác minh trong game; đóng/mở app và nối lại thiết bị đã xác minh.
3. PC ↔ iPhone và Android ↔ iPhone: nói/nghe hai chiều, loa, tai nghe/Bluetooth.
4. 0–80m âm lượng đầy đủ, 80–100m giảm dần, ngoài 100m không nghe.
5. Âm lượng từng ID, tắt tiếng từng người, biểu tượng người nói.
6. Bật mic rồi chuyển sang game ít nhất 10 phút; thử cả tắt mic/chỉ nghe ở nền.
7. Cuộc gọi đến, đổi mạng, mất vị trí/game disconnect: giữ an toàn, không tự bật mic.
8. Quyền BQT và giới hạn kết nối vẫn theo backend hiện tại; không sửa backend.

Đã kiểm tra cục bộ: TypeScript, ESLint và 27 bài test dự án đạt trước đóng gói.
PC/APK được chủ server báo test ổn. **Chưa build/ký iOS, chưa test iPhone**;
không được diễn giải các kiểm tra JS là iOS đã chạy ổn.

## Kết quả cần bàn giao lại

- Link TestFlight, version/buildNumber, Bundle ID, tài khoản/team quản lý đã thống nhất.
- IPA đã ký nếu phù hợp quy trình, log build và kết quả test iPhone.
- Mã nguồn/cấu hình đã sửa, không kèm mật khẩu hoặc khóa ký riêng tư.
- Hướng dẫn ai chịu trách nhiệm cập nhật bản sau và quyền truy cập của chủ dự án.

Gói này không chứa backend/VPS, bản Windows, node_modules, APK cũ, nhật ký người
chơi, .env, tài khoản đăng nhập, chứng chỉ hay khóa ký. Chỉ có endpoint công khai.

Tài liệu đối chiếu:
- https://docs.expo.dev/versions/v57.0.0/
- https://docs.expo.dev/build/setup/
- https://docs.expo.dev/build-reference/ios-builds/
- https://developer.apple.com/testflight/
