# Hệ Thống Thi Trắc Nghiệm THPT Chuẩn GDPT 2018 (WebExam)

Hệ thống tổ chức thi và luyện đề trắc nghiệm trực tuyến chuẩn cấu trúc **Chương trình Giáo dục Phổ thông 2018 (Bộ GD&ĐT)**. Hệ thống tách 3 cổng làm việc độc lập (**Học sinh**, **Giáo viên**, **Quản trị viên**), phân quyền cô lập theo bộ môn giảng dạy, chấm bài phía máy chủ, tự động bóc tách đề từ **Word (`.docx`), PDF (`.pdf`) và Ảnh**, giám sát chống gian lận thời gian thực và hỗ trợ **nhận diện riêng cho từng nhà trường (White-Label)**.

- **Bản Production (Vercel):** https://web-exam-alpha.vercel.app
- **Kho mã nguồn:** https://github.com/NamKhanhBui/WebExam

---

## Tính năng chính

### 1. Kiến trúc 3 cổng độc lập & Phân quyền theo Bộ môn (Subject-Scoped RBAC)
Người dùng được điều hướng tự động về đúng không gian làm việc sau khi đăng nhập và được kiểm soát quyền truy cập ở cả giao diện, truy vấn dữ liệu, API máy chủ và Security Rules:

- **Cổng Học sinh (`/student`):** Luyện đề và thi theo khối lớp/môn học; kiểm tra điều kiện ca thi (lớp được thi, khung giờ mở/đóng, mã PIN phòng thi, giới hạn lượt làm); đồng hồ đếm ngược, tự động lưu nháp (`drafts`), tự nộp bài khi hết giờ, xem lịch sử điểm và lời giải theo chế độ công bố đáp án.
- **Cổng Giáo viên (`/teacher`):**
  - **Cô lập tuyệt đối theo bộ môn giảng dạy (`assigned_subjects`):** Giáo viên chỉ xem, tạo, nhập tệp Word/PDF, chỉnh sửa, xóa, chấm lại và xem bảng điểm của **Ngân hàng câu hỏi**, **Đề thi** và **Bài nộp** thuộc bộ môn được phân công (1 môn chính hoặc tối đa 5 môn kiêm nhiệm). Tài khoản chưa gán bộ môn sẽ bị khóa thao tác.
  - Biên soạn đề từ tệp Word/PDF/Ảnh hoặc bốc theo ma trận 3 phần từ Ngân hàng câu hỏi, cấu hình ca thi, xuất bảng điểm Excel theo lớp và chấm lại bài nộp.
- **Cổng Quản trị viên (`/admin`):**
  - Quản lý 10 bộ môn THPT, cấp tài khoản đơn lẻ hoặc **nhập hàng loạt từ Excel** (500–2.000 tài khoản, cột `Bo_mon_giang_day` cho Giáo viên, tự đồng bộ danh sách lớp và xuất phiếu tài khoản theo từng lớp).
  - Quản lý **Mã mời Giáo viên** tại `/admin/settings` (giới hạn lượt, hạn dùng, khóa/mở, xóa mã) để Giáo viên tự đăng ký và tự động kích hoạt đúng bộ môn.
  - Phân công/điều chỉnh bộ môn giảng dạy, theo dõi nhật ký vi phạm chống gian lận toàn trường và cấu hình **White-Label** (tên trường, logo, màu chủ đạo, năm học, danh sách lớp, bật/tắt tự đăng ký).

### 2. Chuẩn đề 3 phần GDPT 2018 & Chấm bài bảo mật phía máy chủ
- **Phần I (Trắc nghiệm 4 lựa chọn A–D):** `0,25 điểm/câu`.
- **Phần II (Trắc nghiệm Đúng/Sai — 4 ý `a, b, c, d`):** Tính điểm lũy tiến chuẩn Bộ GD&ĐT (`1 ý: 0,1đ`, `2 ý: 0,25đ`, `3 ý: 0,5đ`, `4 ý: 1,0đ`).
- **Phần III (Trả lời ngắn):** Đáp số tối đa 4 ký tự (VD: `-2,5`, `7,35`, `1990`), `0,5 điểm/câu`.
- **Công thức & Ngữ liệu:** Hiển thị LaTeX bằng **KaTeX** (tự động chuyển đổi Word Equation OMML sang LaTeX), hỗ trợ đoạn văn đọc hiểu dùng chung (`passage`) cho môn Tiếng Anh / Ngữ văn.
- **Tách bạch đề thi và đáp án (Zero-Leak):** Đề công khai nằm tại `exams/{id}/questions`; đáp án và lời giải (`answer_keys`), mã PIN phòng thi (`session_secret`) và chi tiết bài làm bị khóa (`private_review`) chỉ Giáo viên đúng bộ môn, Quản trị viên và API `/api/submit-exam` được phép truy cập.

### 3. Bóc tách đề thi & Cắt hình minh họa từ Word, PDF và Ảnh
- **Tệp Word (`.docx`):** Đọc trực tiếp `word/document.xml` và `word/_rels/document.xml.rels` qua `JSZip`, chuyển công thức OMML sang LaTeX, tự tách ảnh minh họa từ `word/media/*` (lọc bỏ mảnh icon nhỏ `< 45×35 px`, hỗ trợ bố cục bảng 2 cột và cảnh báo định dạng `.wmf`/`.emf`).
- **Tệp PDF (`.pdf`) & Ảnh (`.png`, `.jpg`, `.webp`):**
  - **Chế độ đọc nhanh:** Quét tọa độ dòng, Annotation và đồ họa vector bằng `pdfjs-dist`.
  - **Chế độ AI (`/api/parse-pdf-ai`):** Dùng Gemini phân tích theo cụm 2 trang (chọn được phạm vi trang), nhận diện công thức MathType, bảng số liệu Markdown, tọa độ hình vẽ `figure_box` (`0..1000`), cắt hình trên Canvas kèm bộ lọc chữ thừa ở viền và tự ghép bảng đáp án/lời giải cuối đề.
  - **Khoanh vùng cắt trực tiếp:** Cho phép chọn trang đề gốc và kéo khung cắt lại trong 2 giây, hỗ trợ dán ảnh `Ctrl + V` và tải ảnh hàng loạt (4 luồng song song, nén dưới `1,5 MB`).
- **Nhận diện đa dạng cách đánh dấu đáp án:** Dấu `*` / `[x]` / `✓`, tô nền Highlight, gạch chân, màu chữ nổi bật, in đậm chọn lọc, dòng `Đáp án:` / `Đáp số:`, bảng đáp án riêng cuối đề và lời giải chi tiết.

### 4. Giám sát chống gian lận (Anti-Cheat) & Ca thi chính thức
- Chọn chế độ **Luyện tập** hoặc **Kiểm tra lấy điểm**, giới hạn lớp được thi, khung giờ mở/đóng đề, mã PIN phòng thi, giới hạn lượt làm và chế độ mở đáp án (`immediately`, `after_close`, `score_only`).
- Tùy chọn bật/tắt chống gian lận theo từng đề (`1–20` lần vi phạm tối đa): bắt buộc toàn màn hình (**Fullscreen**), ghi nhận chuyển tab, rời cửa sổ, sao chép/dán, chuột phải, mở DevTools và tự thu bài khi vượt giới hạn.

---

## Kiến trúc & Công nghệ

- **Frontend:** React 18, Vite 5, React Router v6, KaTeX, `pdfjs-dist`, `jszip`, `mammoth`, `xlsx`.
- **Cloud Backend & Serverless APIs (Vercel + Firebase):**
  - **Vercel Serverless Functions (`frontend/api/`):**
    - `POST/GET /api/submit-exam`: Xác thực ca thi, chấm điểm GDPT 2018 phía máy chủ, kiểm soát mở đáp án theo giờ đóng đề và kiểm tra quyền bộ môn.
    - `POST /api/parse-pdf-ai`: Bóc tách đề PDF/Ảnh, trích xuất LaTeX, bảng số liệu, tọa độ `figure_box` và đáp án bằng `@google/genai` (có fallback model tự động).
    - `POST /api/bulk-import-users` & `/api/admin-users`: Cấp tài khoản hàng loạt qua Firebase Identity Toolkit, quản lý/xóa tài khoản an toàn.
    - `POST /api/upload-image`: Lưu trữ hình minh họa đề thi, ngân hàng câu hỏi và logo trường lên **Vercel Blob** (dự phòng Firebase Storage).
    - `GET/POST/PATCH/DELETE /api/teacher-invites` & `POST /api/register-teacher`: Quản lý mã mời Giáo viên theo trường và đăng ký tự động gán bộ môn.
  - **Firebase Authentication:** Email/Password kết hợp ánh xạ tên đăng nhập tại `usernames/{uname}`.
  - **Cloud Firestore:** `users`, `usernames`, `exams` (`questions`, `answer_keys`, `session_secret`), `question_banks`, `drafts`, `submissions` (`private_review`), `settings/school_profile` — bảo vệ bằng [firestore.rules](./firestore.rules).
  - **Firebase Storage:** `exam-images/`, `bank-images/`, `brand-logos/` — bảo vệ bằng [storage.rules](./storage.rules).
  - **Vercel:** Hosting SPA và Serverless APIs cấu hình tại [frontend/vercel.json](./frontend/vercel.json).
- **Hạ tầng On-Premise / Microservices cục bộ:** Thư mục `api-gateway/`, `services/`, `sql/` và tệp [docker-compose.yml](./docker-compose.yml) phục vụ triển khai mạng LAN / máy chủ riêng.

---

## Tổng quan 2 mô hình triển khai chính

| Tiêu chí | Mô hình 1: Cloud Single-Tenant *(Sẵn sàng Production)* | Mô hình 3: On-Premise / Máy chủ riêng tại trường *(Docker LAN)* |
| :--- | :--- | :--- |
| **Đối tượng phù hợp** | Trường THPT không có phòng server, trung tâm luyện thi, giáo viên dạy thêm | Trường có phòng máy chủ riêng, trường chuyên cần thi tập trung ngắt Internet |
| **Hạ tầng mỗi trường** | 1 Project **Vercel** + 1 Project **Firebase** riêng, nối chung 1 repo GitHub | 1 máy chủ vật lý tại phòng server trường (hoặc 1 VPS riêng) chạy **Docker** |
| **Cô lập dữ liệu** | 100% độc lập giữa các trường A, B, C | 100% dữ liệu lưu trực tiếp trên ổ cứng máy chủ của trường |
| **Thi ngắt Internet (LAN)** | Không (chống gian lận trên trình duyệt) | Có (ngắt Internet phòng máy, chỉ mở truy cập IP máy chủ thi nội bộ) |
| **Quản trị hạ tầng (Server)** | Nhà cung cấp (hoặc cán bộ IT trường nếu bàn giao tài khoản Cloud riêng) | Tổ CNTT / Cán bộ kỹ thuật của nhà trường |
| **Quản trị nghiệp vụ (`/admin`)** | Cán bộ giáo vụ / Quản trị viên từng trường | Cán bộ giáo vụ / Quản trị viên từng trường |

---

## Hướng dẫn triển khai Mô hình 1: Cloud Single-Tenant (Vercel + Firebase)

Mô hình này cho phép triển khai đồng thời cho nhiều trường THPT độc lập (VD: Trường A, B, C) từ **1 kho GitHub duy nhất**, không cần sửa mã nguồn. Khi bạn đẩy bản cập nhật lên GitHub, toàn bộ các trường tự động cập nhật đồng loạt.

```text
Repo GitHub duy nhất (WebExam)
 ├── Trường A (thpta.webexam.vn) ──► Project Vercel A ──► Project Firebase A (DB, Auth, Storage riêng)
 ├── Trường B (thptb.webexam.vn) ──► Project Vercel B ──► Project Firebase B (DB, Auth, Storage riêng)
 └── Trường C (thptc.webexam.vn) ──► Project Vercel C ──► Project Firebase C (DB, Auth, Storage riêng)
```

### Bước 1: Tạo Project Firebase riêng cho từng trường
Lặp lại các bước sau cho mỗi trường (A, B, C):
1. Tạo Project mới trên **Firebase Console** (nâng lên gói **Blaze** nếu chạy thật và đặt **Budget Alert** trên Google Cloud để kiểm soát chi phí).
2. Bật **Authentication > Sign-in method > Email/Password**. Thêm tên miền của trường (VD: `thpta.webexam.vn`) vào **Authentication > Settings > Authorized domains**.
3. Tạo **Cloud Firestore** (chọn khu vực **`asia-southeast1` – Singapore** để tối ưu độ trễ tại Việt Nam) và xuất bản [firestore.rules](./firestore.rules):
   ```bash
   npx firebase-tools deploy --only firestore:rules --project <PROJECT_ID_CUA_TRUONG> --non-interactive
   ```
4. Bật **Firebase Storage** và xuất bản [storage.rules](./storage.rules):
   ```bash
   npx firebase-tools deploy --only storage --project <PROJECT_ID_CUA_TRUONG> --non-interactive
   ```
5. Vào **Project Settings > Service accounts > Generate new private key** để tải tệp JSON dùng cho biến `FIREBASE_SERVICE_ACCOUNT_JSON`.

### Bước 2: Cấu hình biến môi trường

#### Biến môi trường Frontend (`frontend/.env` và Vercel Environment Variables)
| Biến môi trường | Mô tả |
| :--- | :--- |
| `VITE_FIREBASE_API_KEY` | Khóa `apiKey` của Firebase Web App |
| `VITE_FIREBASE_AUTH_DOMAIN` | `authDomain` (VD: `webexam-thpta.firebaseapp.com`) |
| `VITE_FIREBASE_PROJECT_ID` | `projectId` (VD: `webexam-thpta`) |
| `VITE_FIREBASE_STORAGE_BUCKET` | `storageBucket` (VD: `webexam-thpta.firebasestorage.app`) |
| `VITE_FIREBASE_MESSAGING_SENDER_ID` | `messagingSenderId` |
| `VITE_FIREBASE_APP_ID` | `appId` |
| `VITE_FIREBASE_MEASUREMENT_ID` | `measurementId` (tùy chọn) |
| `VITE_SCHOOL_NAME`, `VITE_SCHOOL_SHORT_NAME` | Tên đầy đủ và tên rút gọn mặc định của trường |
| `VITE_SCHOOL_LOGO_URL`, `VITE_SCHOOL_ACCENT_HUE` | URL logo và tông màu chủ đạo OKLCH (`258`, `152`, `25`, `285`, `200`) |
| `VITE_ACADEMIC_YEAR`, `VITE_SUPPORT_CONTACT` | Năm học và thông tin hỗ trợ kỹ thuật |
| `VITE_ALLOW_SELF_REGISTER` | `true` (cho phép học sinh tự đăng ký) hoặc `false` (chỉ Admin nhập Excel) |

#### Biến môi trường phía Máy chủ *(CHỈ cấu hình trên Vercel, KHÔNG dùng tiền tố `VITE_`)*
| Biến môi trường | Mô tả |
| :--- | :--- |
| `FIREBASE_SERVICE_ACCOUNT_JSON` | Service Account JSON của Firebase (dạng 1 dòng hoặc Base64) cho `/api/submit-exam`, `/api/bulk-import-users`, `/api/admin-users`, `/api/teacher-invites` và `/api/register-teacher` |
| `GEMINI_API_KEY` | Khóa Gemini API để bật trình đọc PDF/Ảnh bằng AI (`/api/parse-pdf-ai`) |
| `BLOB_READ_WRITE_TOKEN` | Token Vercel Blob để lưu trữ hình minh họa và logo trường (`/api/upload-image`) |

### Bước 3: Tạo Project Vercel cho từng trường và gắn tên miền
1. Trên Vercel (khuyến nghị gói **Pro** khi triển khai thương mại), chọn **Add New > Project** và kết nối kho GitHub `NamKhanhBui/WebExam`.
2. Đặt **Root Directory** là `frontend`, **Framework Preset** là `Vite`, **Output Directory** là `dist`.
3. Dán đầy đủ bộ biến môi trường của trường đó (Bước 2) vào **Settings > Environment Variables** rồi chọn **Deploy**.
4. Vào **Settings > Domains**, gắn subdomain (VD: `thpta.webexam.vn`) hoặc tên miền riêng của trường (`thi.thpta.edu.vn`) theo bản ghi DNS CNAME.

### Bước 4: Khởi tạo tài khoản Quản trị viên và bàn giao trường
1. Truy cập trang web của trường, đăng ký tài khoản đầu tiên (mật khẩu tối thiểu 6 ký tự).
2. Vào **Firebase Console > Firestore Database > `users/{uid}`**, sửa trường `roles` thành `["admin"]`.
3. Đăng nhập vào `/admin/settings` để hoàn thiện logo, danh sách lớp, tạo mã mời Giáo viên hoặc nhập hàng loạt tài khoản từ tệp Excel tại `/admin/users`.

---

## Hướng dẫn triển khai Mô hình 3: On-Premise / Máy chủ riêng tại trường (Docker & LAN)

Mô hình này cài đặt hệ thống trực tiếp lên **máy chủ đặt trong phòng server của trường** hoặc **VPS riêng**, phù hợp với các kỳ thi tập trung tại phòng máy Tin học cần ngắt Internet ra ngoài để chống gian lận.

> **Lưu ý về trạng thái mã nguồn hiện tại:**
> Giao diện `frontend/` hiện đang kết nối tới **Firebase + Vercel Serverless Functions** ([firebaseApi.js](./frontend/src/services/firebaseApi.js)). Bộ `api-gateway/`, `services/` và `sql/` trong [docker-compose.yml](./docker-compose.yml) là nền tảng microservices chạy PostgreSQL độc lập (chứa các dịch vụ `auth`, `user`, `exam`, `submission`, `result`). Để vận hành 100% không cần Internet với đầy đủ tính năng mới nhất (chấm điểm 3 phần GDPT 2018, phân quyền bộ môn, lưu ảnh cục bộ), cần bổ sung lớp Adapter gọi `api-gateway` tại `frontend/src/services/` và đồng bộ các bảng dữ liệu mới vào `sql/`.

### Bước 1: Chuẩn bị máy chủ tại trường
- **Cấu hình tối thiểu (cho 500–1.500 học sinh):** 4 vCPU, 8 GB RAM, 100 GB SSD, bộ lưu điện **UPS**, hệ điều hành **Ubuntu Server 22.04/24.04 LTS** (khuyến nghị).
- Cài đặt **Docker Engine** và **Docker Compose v2**.
- Mở tường lửa `UFW` chỉ cho phép cổng `80` (HTTP), `443` (HTTPS) và `22` (SSH quản trị). **Khóa toàn bộ cổng nội bộ** (`5432`, `3001–3005`, `4000`) khỏi truy cập bên ngoài.

### Bước 2: Đổi khóa bảo mật trước khi chạy
Trước khi đưa lên máy chủ thật của từng trường, **bắt buộc thay đổi** các giá trị mặc định trong [docker-compose.yml](./docker-compose.yml) (hoặc tách ra tệp `.env` riêng của từng trường):
- Thay `JWT_SECRET` bằng chuỗi ngẫu nhiên dài tối thiểu 32 ký tự (khác nhau giữa các trường A, B, C).
- Thay `POSTGRES_PASSWORD` bằng mật khẩu mạnh cho từng cơ sở dữ liệu.
- Thay `TEACHER_INVITE_CODE` theo quy ước riêng của nhà trường.

### Bước 3: Build và khởi chạy bằng Docker Compose
Tại thư mục gốc dự án trên máy chủ của trường:

```bash
# Build và khởi chạy toàn bộ container ở chế độ nền
docker compose up -d --build

# Kiểm tra trạng thái các container
docker compose ps

# Theo dõi nhật ký hệ thống
docker compose logs -f
```

Các lệnh bảo trì thường dùng:
```bash
# Build lại sạch hoàn toàn khi cập nhật phiên bản mới
docker compose build --no-cache
docker compose up -d

# Dừng hệ thống nhưng giữ nguyên dữ liệu PostgreSQL
docker compose down

# Dừng và xóa toàn bộ dữ liệu DB (chỉ dùng khi muốn khởi tạo lại từ đầu)
docker compose down -v
```

### Bước 4: Cấu hình mạng phòng thi (LAN ngắt Internet) & Sao lưu
1. **Cấu hình IP cố định & Reverse Proxy:**
   - Gán IP nội bộ cố định cho máy chủ (VD: `192.168.1.10`) và dùng **Nginx** hoặc **Caddy** chuyển tiếp cổng `80/443` vào giao diện web (`5173`) và API Gateway (`4000`).
   - Nếu trường có IP tĩnh và muốn học sinh luyện đề ở nhà, trỏ tên miền (VD: `thi.thpta.edu.vn`) về IP tĩnh và bật SSL (Let's Encrypt).
2. **Chế độ phòng máy chống gian lận:**
   - Khi thi chính thức tại phòng Tin học, cán bộ mạng trường ngắt tuyến ra Internet của dải mạng phòng máy và chỉ giữ kết nối LAN tới IP máy chủ thi (`192.168.1.10`).
   - Nếu dùng tính năng bóc đề AI (`/api/parse-pdf-ai`), chỉ cần máy chủ có kết nối Internet lúc giáo viên soạn đề; phòng máy học sinh vẫn ngắt Internet hoàn toàn.
3. **Sao lưu cơ sở dữ liệu tự động mỗi đêm:**
   Thêm lịch `cron` trên Ubuntu Server (VD: 02:00 sáng hàng ngày) để xuất bản sao lưu PostgreSQL ra ổ đĩa dự phòng hoặc NAS của trường:
   ```bash
   0 2 * * * docker exec exam-quiz-result-db-1 pg_dump -U postgres result_db | gzip > /backup/result_db_$(date +\%F).sql.gz
   ```

---

## Phát triển, kiểm thử & Demo đa trường cục bộ

### 1. Chạy phát triển và kiểm thử tự động
Sao chép tệp mẫu môi trường trước khi chạy:
```bash
cp frontend/.env.example frontend/.env
```

Chạy kiểm thử và máy chủ phát triển:
```bash
cd frontend
npm install
npm test        # Chạy toàn bộ 12 bộ kiểm thử (parser, bảo mật & chấm điểm, ca thi, bulk users, đề Word thật, phân quyền bộ môn, cắt hình, MathType, PDF AI, mã mời GV, quản trị user & rate limit, web security)
npm run dev     # Chạy giao diện tại http://localhost:5173
npm run build   # Build bản Production vào frontend/dist
```

### 2. Chạy demo mô phỏng 3 trường A, B, C song song trên máy cục bộ
Dự án có sẵn 3 tệp cấu hình White-Label mẫu ([frontend/.env.thpt-a](./frontend/.env.thpt-a), [frontend/.env.thpt-b](./frontend/.env.thpt-b), [frontend/.env.thpt-c](./frontend/.env.thpt-c)) để mô phỏng 3 trường độc lập với tên trường, màu chủ đạo và chính sách tự đăng ký khác nhau:

```bash
cd frontend
npx vite --mode thpt-a --port 5173   # Trường THPT Chuyên A (Xanh Cobalt, bật tự đăng ký)
npx vite --mode thpt-b --port 5174   # Trường THPT Nguyễn Trãi (Xanh Lá Sư phạm, bật tự đăng ký)
npx vite --mode thpt-c --port 5175   # Trường THPT Chu Văn An (Đỏ Đô Truyền thống, tắt tự đăng ký)
```
*(Ghi chú: Cờ `VITE_BRAND_LOCK_ENV=true` chỉ dùng khi demo nhiều cổng cục bộ chung 1 Firebase để tránh ghi đè thương hiệu giữa các cổng; không bật cờ này trên Production để giữ quyền chỉnh sửa trực tiếp trong `/admin/settings`.)*
