# Hệ Thống Thi Trắc Nghiệm THPT Chuẩn GDPT 2018 (WebExam)

Hệ thống tổ chức thi và luyện đề trắc nghiệm trực tuyến chuẩn cấu trúc **Chương trình Giáo dục Phổ thông 2018 (Bộ GD&ĐT)**, tích hợp 3 cổng làm việc độc lập theo vai trò (**Học sinh**, **Giáo viên**, **Quản trị**), phân quyền cô lập theo bộ môn giảng dạy, chấm bài bảo mật phía máy chủ, tự động bóc tách câu hỏi & hình minh họa từ **Word (`.docx`), PDF (`.pdf`) và Ảnh đề thi**, giám sát chống gian lận thời gian thực và hạ tầng **Firebase + Vercel** sẵn sàng vận hành Production.

- **Bản Production (Vercel):** https://web-exam-alpha.vercel.app
- **Kho mã nguồn:** https://github.com/NamKhanhBui/WebExam

---

## Tính năng chính

### 1. Kiến trúc 3 cổng độc lập & Phân quyền cô lập theo Bộ môn (Subject-Scoped RBAC)
Hệ thống tự động định tuyến người dùng về đúng không gian làm việc ngay sau khi đăng nhập qua **Firebase Authentication** và bảo vệ dữ liệu nhiều lớp (UI, truy vấn Firestore, API máy chủ và `firestore.rules`):
- **Cổng Học sinh (`/student`)**: Luyện đề & thi theo khối lớp/môn học, kiểm tra điều kiện ca thi (lớp được thi, khung giờ mở/đóng, mã PIN phòng thi, giới hạn lượt làm), đồng hồ đếm ngược, tự động lưu nháp (`drafts`), nộp bài tự động khi hết giờ, xem lịch sử điểm và lời giải chi tiết theo chế độ công bố đáp án.
- **Cổng Giáo viên (`/teacher`)**:
  - **Cô lập tuyệt đối theo bộ môn phụ trách (`assigned_subjects`)**: Giáo viên chỉ được xem, tạo, nhập tệp Word/PDF, sửa, xóa, chấm lại và xem bảng điểm của **Ngân hàng câu hỏi**, **Đề thi** và **Bài nộp** thuộc bộ môn được Quản trị viên phân công (1 môn chính hoặc tối đa 5 môn kiêm nhiệm). Tài khoản chưa được gán môn sẽ bị khóa thao tác và không có quyền dự phòng sang môn khác.
  - Biên soạn đề từ tệp Word/PDF/Ảnh hoặc bốc theo ma trận 3 phần từ Ngân hàng câu hỏi, cấu hình ca thi, xuất bảng điểm Excel theo lớp và chấm lại bài nộp.
- **Cổng Quản trị (`/admin`)**:
  - Quản lý toàn bộ 10 bộ môn THPT, cấp tài khoản đơn lẻ hoặc **nhập hàng loạt từ Excel** (hỗ trợ 500–2.000 tài khoản, cột `Bo_mon_giang_day` cho Giáo viên, tự đồng bộ danh sách lớp và xuất phiếu tài khoản theo từng lớp).
  - **Tạo & quản lý Mã mời Giáo viên theo từng trường** tại `/admin/settings` (giới hạn lượt, hạn dùng, khóa/mở, xóa mã) để Giáo viên tự đăng ký và tự động kích hoạt đúng môn học giảng dạy.
  - Phân công / điều chỉnh **Bộ môn giảng dạy** cho Giáo viên, theo dõi nhật ký vi phạm chống gian lận toàn trường, cấu hình **nhận diện nhà trường (White-Label)** tại `/admin/settings` (tên trường, logo, màu chủ đạo, năm học, danh sách lớp, bật/tắt tự đăng ký).

### 2. Chuẩn cấu trúc đề 3 phần GDPT 2018 & Chấm bài bảo mật phía máy chủ
- **Phần I (Trắc nghiệm 4 lựa chọn A–D)**: `0,25 điểm/câu`.
- **Phần II (Trắc nghiệm Đúng/Sai — 4 ý `a, b, c, d`)**: Tính điểm lũy tiến chuẩn Bộ GD&ĐT (`1 ý đúng: 0,1đ`, `2 ý: 0,25đ`, `3 ý: 0,5đ`, `4 ý: 1,0đ`).
- **Phần III (Trả lời ngắn)**: Ô điền đáp số tối đa 4 ký tự (VD: `-2,5`, `7,35`, `1990`), `0,5 điểm/câu`.
- **Công thức & Ngữ liệu**: Hiển thị công thức LaTeX sắc nét bằng **KaTeX** (hỗ trợ chuyển đổi tự động Word Equation OMML sang LaTeX), hỗ trợ đoạn văn đọc hiểu dùng chung (`passage`) cho môn Tiếng Anh / Ngữ văn.
- **Tách bạch đề thi và đáp án (Zero-Leak)**: Đề công khai lưu tại `exams/{id}/questions`, trong khi đáp án + lời giải (`answer_keys`), mã PIN phòng thi (`session_secret`) và chi tiết bài làm bị khóa (`private_review`) chỉ Giáo viên đúng bộ môn, Quản trị viên và API máy chủ (`/api/submit-exam`) được phép truy cập.

### 3. Tự động bóc tách đề thi & Cắt hình minh họa từ Word, PDF và Ảnh
- **Tệp Word (`.docx`)**:
  - Đọc trực tiếp `word/document.xml` và `word/_rels/document.xml.rels` qua `JSZip`, chuyển đổi công thức OMML sang LaTeX.
  - **Tự động tách ảnh minh họa** từ `word/media/*`, lọc bỏ mảnh icon/ký tự công thức nhỏ (`< 45×35 px`), hỗ trợ bố cục bảng 2 cột phổ biến (cột trái là câu hỏi & A/B/C/D, cột phải là hình vẽ) và ghi chú rõ khi gặp định dạng Windows cũ (`.wmf`/`.emf`).
- **Tệp PDF (`.pdf`) & Ảnh chụp đề (`.png`, `.jpg`, `.webp`)**:
  - **Chế độ đọc nhanh**: Quét tọa độ dòng, Annotation và đồ họa vector bằng `pdfjs-dist`.
  - **Chế độ AI (`/api/parse-pdf-ai`)**: Dùng Gemini phân tích PDF nhiều trang theo cụm 2 trang (chọn được phạm vi trang), hỗ trợ công thức MathType, bảng số liệu Markdown, tự động nhận diện tọa độ `figure_box` (`0..1000`), cắt hình sắc nét trên Canvas kèm bộ lọc chữ thừa ở viền, và ghép bảng đáp án / lời giải cuối đề xuyên trang.
  - **Khoanh vùng cắt trực tiếp trên trình duyệt**: Cho phép giáo viên chọn trang đề gốc và kéo khung cắt lại / chọn vùng hình trong 2 giây, kèm tính năng dán ảnh `Ctrl + V` và tự động tải ảnh hàng loạt (4 luồng song song, tự nén nhẹ dưới `1,5 MB`) lên Firebase Storage khi phát hành đề hoặc lưu vào Ngân hàng câu hỏi.
- **Nhận diện đa dạng kiểu đánh dấu đáp án**: Dấu `*` / `[x]` / `✓`, tô nền Highlight / màu ô bảng, gạch chân, màu chữ nổi bật, in đậm chọn lọc, dòng `Đáp án:` / `Đáp số:`, **Bảng đáp án riêng cuối đề** và **Lời giải chi tiết**.

### 4. Giám sát chống gian lận (Anti-Cheat Proctoring) & Ca thi chính thức
- Tùy chọn chế độ **Luyện tập** hoặc **Kiểm tra lấy điểm**, giới hạn lớp được thi, khung giờ mở/đóng đề, mã PIN phòng thi, giới hạn lượt làm và chế độ mở đáp án (`immediately`, `after_close`, `score_only`).
- Tùy chọn bật/tắt chống gian lận theo từng đề (`1–20` lần vi phạm tối đa): bắt buộc toàn màn hình (**Fullscreen**), ghi nhận chuyển tab, rời cửa sổ, sao chép/dán, chuột phải, mở DevTools và tự động thu bài khi vượt giới hạn.

---

## Kiến trúc & Công nghệ

- **Frontend:** React 18, Vite 5, React Router v6, KaTeX, `pdfjs-dist`, `jszip`, `mammoth`, `xlsx`.
- **Cloud Backend & Serverless APIs (Vercel + Firebase):**
  - **Vercel Serverless Functions (`frontend/api/`):**
    - `POST/GET /api/submit-exam`: Xác thực ca thi, chấm điểm GDPT 2018 phía máy chủ, khóa/mở xem đáp án theo thời gian đóng đề và kiểm tra quyền bộ môn.
    - `POST /api/parse-pdf-ai`: Đọc PDF nhiều trang / Ảnh đề thi, trích xuất công thức KaTeX, bảng số liệu, tọa độ hình vẽ `figure_box` và đáp án/lời giải bằng `@google/genai` (có fallback model tự động).
    - `POST /api/bulk-import-users`: Cấp tài khoản hàng loạt qua Firebase Identity Toolkit + Firestore commit nguyên tử.
    - `POST /api/upload-image`: Lưu trữ hình minh họa đề thi, ngân hàng câu hỏi và logo trường lên **Vercel Blob** (có dự phòng Firebase Storage).
    - `GET/POST/PATCH/DELETE /api/teacher-invites` & `POST /api/register-teacher`: Quản lý mã mời Giáo viên theo từng trường (chỉ Admin) và đăng ký tài khoản Giáo viên tự động gán bộ môn phía máy chủ.
  - **Firebase Authentication** (Email/Password + ánh xạ tên đăng nhập `usernames/{uname}`).
  - **Cloud Firestore** (`users`, `usernames`, `exams` + subcollections `questions`/`answer_keys`/`session_secret`, `question_banks`, `drafts`, `submissions` + `private_review`, `settings/school_profile`) bảo vệ bằng [firestore.rules](./firestore.rules).
  - **Firebase Storage** (`exam-images/`, `bank-images/`, `brand-logos/`) bảo vệ bằng [storage.rules](./storage.rules).
  - **Vercel** hosting SPA + Serverless APIs ([frontend/vercel.json](./frontend/vercel.json)).
- **Triển khai On-Premise / Microservices cục bộ (tùy chọn):** Thư mục `api-gateway/`, `services/` và `docker-compose.yml` được giữ lại cho nhu cầu cài đặt mạng LAN nội bộ.

---

## Hướng dẫn cài đặt & Triển khai

### 1. Cấu hình biến môi trường
Sao chép tệp mẫu và điền thông tin từ **Firebase Console > Project Settings**:

```bash
cp frontend/.env.example frontend/.env
```

#### Biến môi trường Frontend (`frontend/.env` & Vercel Environment Variables)
| Biến môi trường | Mô tả |
| :--- | :--- |
| `VITE_FIREBASE_API_KEY` | Khóa `apiKey` của Firebase Web App |
| `VITE_FIREBASE_AUTH_DOMAIN` | `authDomain` (VD: `web-exam-thpt.firebaseapp.com`) |
| `VITE_FIREBASE_PROJECT_ID` | `projectId` (VD: `web-exam-thpt`) |
| `VITE_FIREBASE_STORAGE_BUCKET` | `storageBucket` (VD: `web-exam-thpt.firebasestorage.app`) |
| `VITE_FIREBASE_MESSAGING_SENDER_ID` | `messagingSenderId` |
| `VITE_FIREBASE_APP_ID` | `appId` |
| `VITE_FIREBASE_MEASUREMENT_ID` | `measurementId` (tùy chọn) |
| `VITE_SCHOOL_*`, `VITE_ACADEMIC_YEAR`, `VITE_SUPPORT_CONTACT`, `VITE_ALLOW_SELF_REGISTER` | Giá trị mặc định nhận diện nhà trường (có thể ghi đè trực tiếp trong `/admin/settings`) |

#### Biến môi trường phía Máy chủ (CHỈ cấu hình trên Vercel Environment Variables, KHÔNG dùng tiền tố `VITE_`)
| Biến môi trường | Mô tả |
| :--- | :--- |
| `FIREBASE_SERVICE_ACCOUNT_JSON` | Service Account JSON của Firebase (dạng 1 dòng hoặc Base64) để bật `/api/submit-exam`, `/api/bulk-import-users`, `/api/teacher-invites` và `/api/register-teacher` |
| `GEMINI_API_KEY` | Khóa Gemini API để bật trình đọc PDF / Ảnh bằng AI (`/api/parse-pdf-ai`) |
| `BLOB_READ_WRITE_TOKEN` | Token Vercel Blob để lưu trữ hình minh họa đề thi và logo trường (`/api/upload-image`) |

### 2. Thiết lập Firebase Console & Rules
1. Bật **Authentication > Email/Password** và thêm tên miền Vercel vào **Authorized domains**.
2. Tạo **Cloud Firestore** và xuất bản [firestore.rules](./firestore.rules):
   ```bash
   npx firebase-tools deploy --only firestore:rules --project <YOUR_PROJECT_ID> --non-interactive
   ```
   *(Hoặc dán trực tiếp nội dung `firestore.rules` vào **Firebase Console > Firestore Database > Rules > Publish**).*
3. Bật **Firebase Storage** và xuất bản [storage.rules](./storage.rules) để lưu hình minh họa câu hỏi và logo trường.
4. Tạo tài khoản Quản trị viên đầu tiên bằng cách đăng ký 1 tài khoản trên web, sau đó sửa `roles` trong `users/{uid}` trên Firestore thành `["admin"]`. Các tài khoản Giáo viên cần được Quản trị viên cấp và gán **Bộ môn giảng dạy** tại `/admin/users`.

### 3. Chạy phát triển & kiểm thử cục bộ
```bash
cd frontend
npm install
npm test        # Chạy toàn bộ 10 bộ kiểm thử (42 suites: parser, bảo mật & chấm điểm, ca thi, bulk users, đề Word thật, phân quyền bộ môn, cắt hình, MathType, PDF AI, mã mời giáo viên)
npm run dev     # Chạy giao diện tại http://localhost:5173
npm run build   # Build bản Production vào frontend/dist
```

Hoặc chạy bản Microservices nội bộ bằng Docker Compose:
```bash
docker compose up -d --build
```

### 4. Triển khai lên Vercel
1. Kết nối kho GitHub `NamKhanhBui/WebExam` trên Vercel.
2. Cấu hình **Root Directory** là `frontend`, **Framework Preset** là `Vite`, **Output Directory** là `dist`.
3. Thêm đầy đủ các biến `VITE_FIREBASE_*`, `FIREBASE_SERVICE_ACCOUNT_JSON` và `GEMINI_API_KEY` vào **Environment Variables** rồi triển khai.
