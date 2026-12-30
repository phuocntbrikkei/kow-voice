# KOW Voice 2.0 cho iOS

Bản thử tiếp nối gói Git ngày 15/10, giữ định danh kow-voice.chillscripts.net. Những hướng dẫn mang số 1.x chỉ dùng tra cứu lịch sử. Backend yêu cầu giao thức 2.

## Hướng dẫn nhóm build iOS 2.0.0

1. Dùng đúng tài khoản phát hành và ứng dụng cũ trên App Store Connect. Đối chiếu Bundle ID kow-voice.chillscripts.net. Nếu khác thì dừng để kiểm tra. Không tạo ứng dụng khác. Kiểm tra số build còn trống. app.json đang là 12 nên bản ký đầu tiên mặc định là 13.
2. Trên Mac, giải nén vào thư mục mới, dùng Node 22.13 trở lên và dưới 25, pnpm 11.25.0, Xcode và CocoaPods. Chạy **bash check-ios-mac.sh** ngay trước khi sửa tệp. Lệnh kiểm tra mã nguồn, chạy test, tạo dự án iOS, cài Pods và biên dịch Release không ký. Không tự tải lên TestFlight. Nếu lỗi, dừng lại, xem dòng lỗi đầu tiên và build/qa-release.log nếu có.
3. Khi kiểm tra đạt, nếu build 13 đã dùng thì đặt ios.buildNumber trong app.json bằng số dự kiến trừ 1. Không đổi 2.0.0. Đặt profile App Store đúng ứng dụng tại keys/kowvoice.mobileprovision trên Mac. Chứng chỉ và khóa ký chỉ có trong Keychain bên build. Không đưa chúng vào ZIP hoặc Git. Script cần Ruby có gem xcodeproj. Nếu nhóm sử dụng Apple Distribution, đặt biến KOW_SIGN_IDENTITY theo chứng chỉ hiện có.
4. Chạy **bash build-ipa.sh**. Dùng thư mục riêng nếu đã có kết quả dựng cũ. Script kiểm tra đúng nhóm, ứng dụng, phiên bản và số build trong archive và IPA. Không dùng --bump-version. Không gửi lên TestFlight nếu có lỗi. Bên phát hành vẫn cần xác thực IPA bằng công cụ Apple và chọn đúng ứng dụng khi tải lên.
5. Ưu tiên thử nội bộ trên hai iPhone trước khi mở cho cả cộng đồng. Kiểm tra nâng cấp từ bản cũ, cài mới và từng tình huống dưới đây. Nếu lỗi, ghi mẫu máy, phiên bản iOS, số build, tình huống và thời điểm. Không chia sẻ chứng chỉ, khóa hoặc dữ liệu phiên.

Đã kiểm tra mã nguồn trên Windows, không có kết quả ký hay chạy iPhone thật. Khi tạo thử dự án trên Windows, bước đổi kích thước ảnh của sips được mô phỏng bằng thư viện ảnh cục bộ. Trên Mac dùng sips gốc.

## Kiểm thử trên máy

1. Vào Survival và mở Voice. Kết nối để nghe, mic ban đầu tắt. Bật mic bằng nút lớn. Ra màn hình chọn nhân vật trên 30 giây rồi vào lại. Khi chưa có tọa độ, không được phát hoặc nghe. Kiểm tra bằng thiết bị thứ hai.
2. Thử trong nền, đổi Wi-Fi và mạng di động, nhận cuộc gọi. Chỉ khôi phục khi hệ điều hành cho phép. Tắt mic bằng tay, rút tai nghe hoặc bị quản trị tắt mic thì không tự mở lại. Thử ngắt Voice khi đang nối lại.
3. Hai người cùng bầy dùng nút xác minh trong game. Chọn Bầy, kiểm tra nghe được ngoài 1.000 m. Rời bầy phải im tiếng sau khi máy chủ nhận vị trí mới. Người thứ ba không cùng bầy không được nghe. Cả hai phát cho cả bầy và người gần.
4. Kiểm tra hai chiều với 100, 300, 1.000 m. Kéo giảm phạm vi rồi vào lại. Thử giữ để nói và thả nút khi mạng yếu.
5. Phiên chỉ nhập ID dùng kênh Ở gần. Người dùng 1.x nên cập nhật đồng bộ để nghe người đã xác minh 2.0.
