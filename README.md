# Hệ Thống Thi Trắc Nghiệm THPT Chuẩn GDPT 2018 (WebExam)

Hệ thống tổ chức thi và luyện đề trắc nghiệm trực tuyến chuẩn cấu trúc **Chương trình Giáo dục Phổ thông 2018 (Bộ GD&ĐT)**, tích hợp 3 cổng làm việc độc lập theo vai trò (**Học sinh**, **Giáo viên**, **Quản trị**), trình bóc tách đề thi tự động từ **Word (`.docx`) & PDF (`.pdf`)**, giám sát chống gian lận thời gian thực và hạ tầng **Firebase + Vercel** sẵn sàng vận hành Production.

- **Bản Production (Vercel):** https://web-exam-alpha.vercel.app
- **Kho mã nguồn:** https://github.com/NamKhanhBui/WebExam

---

## Tính năng chính

### 1. Kiến trúc 3 cổng độc lập & Phân quyền chặt chẽ (RBAC)
Hệ thống tự động định tuyến người dùng về đúng không gian làm việc ngay sau khi đăng nhập qua **Firebase Authentication** và chặn truy cập trái tuyến:
- **Cổng Học sinh (`/student`)**: Luyện đề & thi theo khối lớp/môn học, đồng hồ đếm ngược, tự động lưu nháp (`drafts`), nộp bài tự động khi hết giờ, xem lịch sử điểm và chi tiết đáp án + lời giải chi tiết.
- **Cổng Giáo viên (`/teacher`)**: Tạo đề thi trực tiếp từ tệp **Word (`.docx`) / PDF (`.pdf`)** hoặc bốc theo ma trận từ Ngân hàng câu hỏi, chỉnh sửa nội dung/đáp án/công thức toán, dán ảnh minh họa bằng `Ctrl + V`, xem bảng điểm thống kê, xuất Excel và chấm lại toàn bộ bài nộp.
- **Cổng Quản trị (`/admin`)**: Quản lý tài khoản Học sinh/Giáo viên/Admin, phân quyền, theo dõi nhật ký vi phạm chống gian lận toàn hệ thống và xuất báo cáo CSV.

### 2. Chuẩn cấu trúc đề 3 phần GDPT 2018 & Hiển thị Toán học
- **Phần I (Trắc nghiệm 4 lựa chọn A–D)**: `0,25 điểm/câu`.
- **Phần II (Trắc nghiệm Đúng/Sai — 4 ý `a, b, c, d`)**: Tính điểm lũy tiến chuẩn Bộ GD&ĐT (`1 ý đúng: 0,1đ`, `2 ý: 0,25đ`, `3 ý: 0,5đ`, `4 ý: 1,0đ`).
- **Phần III (Trả lời ngắn)**: Ô điền đáp số tối đa 4 ký tự (VD: `-2,5`, `7,35`, `1990`), `0,5 điểm/câu`.
- **Công thức & Hình vẽ**: Hiển thị công thức LaTeX sắc nét bằng **KaTeX**, hỗ trợ tách bạch `svgCode`, `imageUrl` (tải lên **Firebase Storage** qua `Ctrl + V` hoặc chọn file) và `imageNote` (chỉ Giáo viên/Admin thấy).

### 3. Bóc tách đề thi thông minh từ Word (`.docx`) & PDF (`.pdf`)
- Hỗ trợ kéo-thả cả tệp `.docx` (đọc trực tiếp `word/document.xml` qua `JSZip`) và `.pdf` (đọc tọa độ dòng, Annotation và đồ họa vector qua `pdfjs-dist`).
- Tự động nhận diện đa dạng kiểu đánh dấu đáp án:
  - Dấu sao / dấu tích: `*A.`, `A*.`, `A. (*)`, `[x] A.`, `✓ A.`, `*a)`, `*144`.
  - Tô nền Highlight / màu ô bảng (`<w:highlight>`, `<w:shd>`, PDF `/Highlight` & ô tô màu vector).
  - Gạch chân (`<w:u>`, PDF `/Underline`), màu chữ nổi bật (đỏ/xanh…), và **in đậm chọn lọc** (tự bỏ qua khi cả 4 nhãn `A. B. C. D.` đều in đậm).
  - Dòng `Đáp án:` / `Đáp số:` / `[Đúng]` / `[Sai]`.
  - **Bảng đáp án riêng cuối đề** (bao gồm bảng Bộ GD&ĐT đánh số lại theo từng phần và bảng cột Đúng/Sai 4 dòng) và **Lời giải chi tiết**.
- Có giao diện xem trước, lọc các câu *"Chưa rõ đáp án"* và chỉnh nhanh trước khi phát hành đề hoặc lưu vào Ngân hàng câu hỏi.

### 4. Giám sát chống gian lận (Anti-Cheat Proctoring)
- Tùy chọn bật/tắt theo từng đề thi và cấu hình số lần vi phạm tối đa (`1–20` lần).
- Bắt buộc chế độ toàn màn hình (**Fullscreen**), ghi nhận hành vi chuyển tab, rời cửa sổ, sao chép/dán, chuột phải, mở DevTools.
- Tự động thu bài khi vượt quá giới hạn vi phạm và đồng bộ nhật ký chi tiết lên Cloud Firestore.

---

## Kiến trúc & Công nghệ

- **Frontend:** React 18, Vite 5, React Router v6, KaTeX, `pdfjs-dist`, `jszip`, `mammoth`, `xlsx`.
- **Cloud Backend (Production):**
  - **Firebase Authentication** (Email/Password + đăng nhập bằng username).
  - **Cloud Firestore** (`users`, `exams`, `exams/{id}/questions`, `question_banks`, `drafts`, `submissions`) bảo vệ bằng [firestore.rules](./firestore.rules).
  - **Firebase Storage** (`exam-images/`, `bank-images/`) bảo vệ bằng [storage.rules](./storage.rules).
  - **Vercel** hosting SPA ([frontend/vercel.json](./frontend/vercel.json)).
- **Triển khai On-Premise / Microservices cục bộ (tùy chọn):** Thư mục `api-gateway/`, `services/` (`auth`, `user`, `exam`, `submission`, `result`) và `docker-compose.yml` vẫn được giữ lại cho nhu cầu cài đặt mạng LAN nội bộ.

---

## Hướng dẫn cài đặt & Triển khai

### 1. Cấu hình biến môi trường
Sao chép tệp mẫu và điền thông tin Web App từ **Firebase Console > Project Settings > General**:

```bash
cp frontend/.env.example frontend/.env
```

Các biến môi trường cần thiết (cả ở `frontend/.env` lẫn **Vercel > Project Settings > Environment Variables**):

| Biến môi trường | Mô tả |
| :--- | :--- |
| `VITE_FIREBASE_API_KEY` | Khóa `apiKey` của Firebase Web App |
| `VITE_FIREBASE_AUTH_DOMAIN` | `authDomain` (VD: `web-exam-thpt.firebaseapp.com`) |
| `VITE_FIREBASE_PROJECT_ID` | `projectId` (VD: `web-exam-thpt`) |
| `VITE_FIREBASE_STORAGE_BUCKET` | `storageBucket` (VD: `web-exam-thpt.firebasestorage.app`) |
| `VITE_FIREBASE_MESSAGING_SENDER_ID` | `messagingSenderId` |
| `VITE_FIREBASE_APP_ID` | `appId` |
| `VITE_FIREBASE_MEASUREMENT_ID` | `measurementId` (tùy chọn) |
| `VITE_TEACHER_INVITE_CODE` | Mã mời đăng ký tài khoản Giáo viên (mặc định: `GVTHPT2026`) |

### 2. Thiết lập Firebase Console
1. Bật **Authentication > Email/Password** và thêm tên miền Vercel vào **Authorized domains**.
2. Tạo **Cloud Firestore** (Standard edition) và xuất bản quy tắc bảo mật từ tệp `firestore.rules`.
3. *(Tùy chọn)* Bật **Firebase Storage** và xuất bản quy tắc từ tệp `storage.rules` để lưu ảnh dán `Ctrl + V`.
4. Tạo tài khoản Admin đầu tiên bằng cách đăng ký 1 tài khoản trên web, sau đó sửa trường `roles` trong document `users/{uid}` trên Firestore thành `["admin"]`.

### 3. Chạy phát triển & kiểm thử cục bộ
```bash
cd frontend
npm install
npm test        # Chạy bộ kiểm thử tự động cho trình đọc Word/PDF
npm run dev     # Chạy giao diện tại http://localhost:5173
npm run build   # Build bản Production vào frontend/dist
```

Hoặc chạy bằng Docker Compose:
```bash
docker compose up -d --build
```

### 4. Triển khai lên Vercel
1. Kết nối kho GitHub `NamKhanhBui/WebExam` trên Vercel.
2. Cấu hình **Root Directory** là `frontend`, **Framework Preset** là `Vite`, **Output Directory** là `dist`.
3. Thêm các biến `VITE_FIREBASE_*` và `VITE_TEACHER_INVITE_CODE` vào **Environment Variables** rồi bấm **Deploy**.
