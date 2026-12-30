# Build iOS và đưa lên TestFlight bằng Codemagic

Cấu hình nằm trong `codemagic.yaml`, workflow **KOW Voice iOS - TestFlight**.
Build chỉ chạy khi bấm tay. Không đưa file `.p8`, `.p12` hay `.mobileprovision` vào Git.

## Thiết lập một lần

Cần quyền admin của team trên Codemagic và tài khoản Apple Developer đang sở hữu
ứng dụng `kow-voice.chillscripts.net`.

1. **Tạo API key**: App Store Connect > Users and Access > Integrations >
   App Store Connect API > dấu +. Chọn quyền **App Manager**. Tải file `.p8`
   (chỉ tải được một lần), ghi lại Issuer ID và Key ID.
2. **Thêm key vào Codemagic**: Team settings > Team integrations >
   Developer Portal. Đặt tên key đúng là **`KOW_ASC_KEY`**, nhập Issuer ID, Key ID
   và tải file `.p8` lên. Nếu dùng tên khác thì sửa `app_store_connect` trong
   `codemagic.yaml`.
3. **Thêm chứng chỉ**: Team settings > codemagic.yaml settings >
   Code signing identities > iOS certificates.
   - Đã có chứng chỉ Distribution: tải file `.p12` kèm mật khẩu lên.
   - Chưa có: bấm Generate certificate, chọn Apple Distribution, tải file về rồi
     tải lên lại ở mục Upload. Apple giới hạn 3 chứng chỉ Distribution; đừng thu hồi
     chứng chỉ cũ khi chưa biết ai đang dùng.
4. **Thêm provisioning profile**: cùng trang đó, tab iOS provisioning profiles >
   Fetch profiles, chọn profile loại **App Store** của `kow-voice.chillscripts.net`.
   Cột Certificate phải có dấu tích xanh. Nếu chưa có profile, tạo loại App Store
   trên Apple Developer Portal với đúng chứng chỉ ở bước 3 rồi fetch lại.
5. **Thêm ứng dụng**: Applications > Add application > GitHub > chọn repo `kow-voice`.

## Mỗi lần build

1. Mở ứng dụng trên Codemagic, bấm **Start new build**, chọn nhánh `main` và workflow
   **KOW Voice iOS - TestFlight**.
2. Build xong, IPA tự được tải lên App Store Connect. Chờ Apple xử lý rồi mở tab
   TestFlight.
3. Nếu bản build báo **Missing Compliance**, trả lời câu hỏi về mã hóa theo đúng chức
   năng thực tế của app. Cấu hình cố ý không khai thay.
4. Thêm bản build vào nhóm Internal Testing nếu nhóm chưa bật phân phối tự động.

Số build tự tăng: lấy số lớn hơn giữa bản mới nhất trên TestFlight (cùng phiên bản) và
`buildNumber` trong `app.json`, rồi cộng 1. Số mới không được ghi ngược vào Git.

## Khi sửa mã nguồn

Bước đầu của workflow so checksum với `SOURCE-MANIFEST.json`. Sau khi sửa file có trong
danh sách đó, chạy lệnh sau rồi commit cả `SOURCE-MANIFEST.json` và `build-info.json`:

```sh
node scripts/package-recovery.mjs
```

Khi tăng phiên bản, sửa `version` ở cả `app.json` và `package.json`.

## Lỗi thường gặp

| Lỗi | Cách xử lý |
| --- | --- |
| `Source checksum mismatch` | Chạy lệnh ở mục trên rồi commit lại. |
| Không tìm thấy integration `KOW_ASC_KEY` | Tên key trên Codemagic chưa khớp `codemagic.yaml`. |
| Không có profile hoặc chứng chỉ phù hợp | Kiểm tra bước 3 và 4: loại App Store, đúng bundle ID. |
| `App ... not found in App Store Connect` | Key thuộc sai tài khoản Apple, thiếu quyền hoặc ứng dụng chưa được tạo. |
| Lỗi khi build IPA | Mở file log trong mục Artifacts và xem dòng `error:` đầu tiên. |

Bản build ký hoặc tải lên thành công chưa chứng minh mic chạy đúng. Vẫn cần thử trên
iPhone thật theo `KOW-VOICE-2.0.md`.
