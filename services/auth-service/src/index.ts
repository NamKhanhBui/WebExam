import express, { Request, Response } from "express";
import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import { Pool } from "pg";
import cors from "cors";

const app = express();
app.use(cors());
app.use(express.json());

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const JWT_SECRET = process.env.JWT_SECRET || "BuiNamKhanh_SecretKey_BaoVeDoAn2026";
const TEACHER_INVITE_CODE = process.env.TEACHER_INVITE_CODE || "GVTHPT2026";

interface MyJwtPayload extends jwt.JwtPayload {
    id: string;
    username: string;
    roles: string[];
}

const initSchema = async () => {
    try {
        await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS class_name VARCHAR(50);`);
    } catch (err: any) {
        console.error("[AUTH-INIT]:", err.message);
    }
};
initSchema();

app.use((req: Request, res: Response, next) => {
    console.log(`>>> [AUTH-INTERNAL] ${req.method} ${req.url}`);
    next();
});

// --- 1. ROUTE ĐĂNG KÝ HỌC SINH (CỐ ĐỊNH VAI TRÒ STUDENT) ---
app.post("/register", async (req: Request, res: Response) => {
    const { username, email, password, full_name, class_name } = req.body;

    if (!username || !password) {
        return res.status(400).json({ error: "Thiếu thông tin đăng ký, vui lòng điền đầy đủ thông tin" });
    }
    if (String(password).length < 6) {
        return res.status(400).json({ error: "Mật khẩu cần tối thiểu 6 ký tự" });
    }

    const client = await pool.connect();
    try {
        const hash = await bcrypt.hash(password, 10);
        await client.query("BEGIN");

        const userRes = await client.query(
            "INSERT INTO users(username, email, password_hash, full_name, class_name) VALUES($1, $2, $3, $4, $5) RETURNING id",
            [username.trim(), email ? email.trim() : null, hash, full_name || username, class_name || null]
        );
        const userId = userRes.rows[0].id;

        const roleRes = await client.query("SELECT id FROM roles WHERE name='student'");
        if (roleRes.rows[0]) {
            await client.query(
                "INSERT INTO user_roles(user_id, role_id) VALUES($1, $2)",
                [userId, roleRes.rows[0].id]
            );
        }

        await client.query("COMMIT");
        res.status(201).json({ message: "Đăng ký tài khoản học sinh thành công" });
    } catch {
        await client.query("ROLLBACK");
        res.status(400).json({ error: "Tài khoản hoặc email đã tồn tại, vui lòng kiểm tra lại" });
    } finally {
        client.release();
    }
});

// --- 1.1 ROUTE ĐĂNG KÝ GIÁO VIÊN BẰNG MÃ MỜI NHÀ TRƯỜNG ---
app.post("/register-teacher", async (req: Request, res: Response) => {
    const { username, email, password, full_name, class_name, invite_code } = req.body;

    if (!username || !password || !full_name) {
        return res.status(400).json({ error: "Vui lòng điền đầy đủ họ tên, tên đăng nhập và mật khẩu" });
    }
    if (String(password).length < 6) {
        return res.status(400).json({ error: "Mật khẩu cần tối thiểu 6 ký tự" });
    }
    if (!invite_code || String(invite_code).trim() !== TEACHER_INVITE_CODE) {
        return res.status(403).json({ error: "Mã mời giáo viên không hợp lệ. Vui lòng liên hệ Quản trị viên nhà trường." });
    }

    const client = await pool.connect();
    try {
        const hash = await bcrypt.hash(password, 10);
        await client.query("BEGIN");

        const userRes = await client.query(
            "INSERT INTO users(username, email, password_hash, full_name, class_name) VALUES($1, $2, $3, $4, $5) RETURNING id",
            [username.trim(), email ? email.trim() : null, hash, full_name.trim(), class_name ? class_name.trim() : null]
        );
        const userId = userRes.rows[0].id;

        const roleRes = await client.query("SELECT id FROM roles WHERE name='teacher'");
        if (roleRes.rows[0]) {
            await client.query(
                "INSERT INTO user_roles(user_id, role_id) VALUES($1, $2)",
                [userId, roleRes.rows[0].id]
            );
        }

        await client.query("COMMIT");
        res.status(201).json({ message: "Đăng ký tài khoản giáo viên thành công" });
    } catch {
        await client.query("ROLLBACK");
        res.status(400).json({ error: "Tài khoản hoặc email đã tồn tại, vui lòng kiểm tra lại" });
    } finally {
        client.release();
    }
});

// --- 2. ROUTE ĐĂNG NHẬP ---
app.post("/login", async (req: Request, res: Response) => {
    try {
        const { username, password } = req.body;
        const r = await pool.query("SELECT * FROM users WHERE username=$1 OR email=$1", [username]);
        const user = r.rows[0];

        if (!user || !(await bcrypt.compare(password, user.password_hash))) {
            return res.status(400).json({ error: "Sai tài khoản hoặc mật khẩu, vui lòng kiểm tra lại" });
        }

        const rolesQ = await pool.query(
            "SELECT r.name FROM user_roles ur JOIN roles r ON ur.role_id=r.id WHERE ur.user_id=$1",
            [user.id]
        );
        const roles = rolesQ.rows.map((x: any) => x.name);

        const token = jwt.sign(
            { id: user.id, username: user.username, roles },
            JWT_SECRET,
            { expiresIn: "6h" }
        );

        res.json({
            access_token: token,
            user: {
                id: user.id,
                username: user.username,
                email: user.email || "",
                full_name: user.full_name || user.username,
                class_name: user.class_name || "",
                roles
            }
        });
    } catch {
        res.status(500).json({ error: "Lỗi máy chủ xác thực, vui lòng thử lại sau" });
    }
});

// --- 3. THÔNG TIN CÁ NHÂN ---
app.get("/me", async (req: Request, res: Response) => {
    const token = req.headers.authorization?.split(" ")[1];
    if (!token) return res.status(401).json({ error: "No token" });
    try {
        const payload = jwt.verify(token, JWT_SECRET) as MyJwtPayload;
        const r = await pool.query("SELECT email, full_name, class_name FROM users WHERE id=$1", [payload.id]);
        const dbUser = r.rows[0];

        res.json({
            ...payload,
            email: dbUser?.email || "",
            full_name: dbUser?.full_name || payload.username,
            class_name: dbUser?.class_name || ""
        });
    } catch {
        res.status(401).json({ error: "Invalid token" });
    }
});

// --- 4. DANH SÁCH NGƯỜI DÙNG (CHỈ TEACHER / ADMIN) ---
app.get("/users", async (req: Request, res: Response) => {
    const token = req.headers.authorization?.split(" ")[1];
    if (!token) return res.status(401).json({ error: "Vui lòng đăng nhập" });
    try {
        const payload = jwt.verify(token, JWT_SECRET) as MyJwtPayload;
        const roles = (payload.roles || []).map((r) => String(r).toLowerCase());
        if (!roles.includes("admin") && !roles.includes("teacher")) {
            return res.status(403).json({ error: "Học sinh không có quyền truy cập danh sách tài khoản" });
        }

        const r = await pool.query(`
            SELECT u.id, u.username, u.email, u.full_name, u.class_name, r.name as role
            FROM users u
            LEFT JOIN user_roles ur ON u.id = ur.user_id
            LEFT JOIN roles r ON ur.role_id = r.id
            ORDER BY u.created_at DESC
        `);
        res.json(r.rows);
    } catch {
        res.status(401).json({ error: "Phiên đăng nhập không hợp lệ" });
    }
});

// --- 5. ĐỔI MẬT KHẨU & CẬP NHẬT LỚP ---
app.put("/change-password", async (req: Request, res: Response) => {
    const token = req.headers.authorization?.split(" ")[1];
    if (!token) return res.status(401).json({ error: "No token" });

    try {
        const payload = jwt.verify(token, JWT_SECRET) as MyJwtPayload;
        const { oldPassword, newPassword } = req.body;

        const r = await pool.query("SELECT password_hash FROM users WHERE id=$1", [payload.id]);
        const user = r.rows[0];
        if (!user) return res.status(404).json({ message: "Tài khoản không tồn tại" });

        const isMatch = await bcrypt.compare(oldPassword, user.password_hash);
        if (!isMatch) return res.status(400).json({ message: "Mật khẩu hiện tại không đúng" });

        const newHash = await bcrypt.hash(newPassword, 10);
        await pool.query("UPDATE users SET password_hash=$1 WHERE id=$2", [newHash, payload.id]);

        res.json({ message: "Cập nhật mật khẩu thành công" });
    } catch {
        res.status(500).json({ message: "Lỗi máy chủ hoặc phiên đăng nhập hết hạn" });
    }
});

app.patch("/profile", async (req: Request, res: Response) => {
    const token = req.headers.authorization?.split(" ")[1];
    if (!token) return res.status(401).json({ error: "No token" });
    try {
        const payload = jwt.verify(token, JWT_SECRET) as MyJwtPayload;
        const { full_name, class_name } = req.body;
        const r = await pool.query(
            "UPDATE users SET full_name = COALESCE($1, full_name), class_name = COALESCE($2, class_name) WHERE id = $3 RETURNING id, username, email, full_name, class_name",
            [full_name?.trim() || null, class_name !== undefined ? class_name.trim() : null, payload.id]
        );
        res.json(r.rows[0]);
    } catch {
        res.status(500).json({ error: "Không thể cập nhật thông tin hồ sơ" });
    }
});

// --- 6. QUẢN TRỊ TÀI KHOẢN (ADMIN) ---
app.post("/users", async (req: Request, res: Response) => {
    const token = req.headers.authorization?.split(" ")[1];
    if (!token) return res.status(401).json({ error: "Vui lòng đăng nhập" });

    const client = await pool.connect();
    try {
        const payload = jwt.verify(token, JWT_SECRET) as MyJwtPayload;
        const roles = (payload.roles || []).map((r) => String(r).toLowerCase());
        if (!roles.includes("admin")) return res.status(403).json({ error: "Chỉ Admin mới có quyền tạo tài khoản trực tiếp" });

        const { username, email, password, full_name, class_name, role } = req.body;
        if (!username || !password || !full_name) {
            return res.status(400).json({ error: "Vui lòng nhập đầy đủ họ tên, tên đăng nhập và mật khẩu" });
        }
        if (String(password).length < 6) {
            return res.status(400).json({ error: "Mật khẩu cần tối thiểu 6 ký tự" });
        }
        const safeRole = role === "teacher" || role === "admin" ? role : "student";

        const roleRes = await client.query("SELECT id FROM roles WHERE name=$1", [safeRole]);
        if (!roleRes.rows[0]) return res.status(400).json({ error: "Vai trò không hợp lệ" });

        const hash = await bcrypt.hash(password, 10);
        await client.query("BEGIN");
        const userRes = await client.query(
            "INSERT INTO users(username, email, password_hash, full_name, class_name) VALUES($1, $2, $3, $4, $5) RETURNING id, username, email, full_name, class_name",
            [username.trim(), email ? email.trim() : null, hash, full_name.trim(), class_name ? class_name.trim() : null]
        );
        await client.query(
            "INSERT INTO user_roles(user_id, role_id) VALUES($1, $2)",
            [userRes.rows[0].id, roleRes.rows[0].id]
        );
        await client.query("COMMIT");
        res.status(201).json({ success: true, user: { ...userRes.rows[0], role: safeRole } });
    } catch {
        await client.query("ROLLBACK");
        res.status(400).json({ error: "Tên đăng nhập hoặc email đã tồn tại" });
    } finally {
        client.release();
    }
});

app.put("/users/:id/role", async (req: Request, res: Response) => {
    const token = req.headers.authorization?.split(" ")[1];
    if (!token) return res.status(401).json({ error: "No token" });
    const client = await pool.connect();
    try {
        const payload = jwt.verify(token, JWT_SECRET) as MyJwtPayload;
        if (!payload.roles.includes("admin")) return res.status(403).json({ error: "Forbidden" });

        const { id } = req.params;
        const { role } = req.body;

        const roleRes = await client.query("SELECT id FROM roles WHERE name=$1", [role]);
        if (!roleRes.rows[0]) return res.status(400).json({ error: "Vai trò không hợp lệ" });
        const roleId = roleRes.rows[0].id;

        await client.query("BEGIN");
        await client.query("DELETE FROM user_roles WHERE user_id=$1", [id]);
        await client.query("INSERT INTO user_roles (user_id, role_id) VALUES ($1, $2)", [id, roleId]);
        await client.query("COMMIT");

        res.json({ success: true });
    } catch (err: any) {
        await client.query("ROLLBACK");
        res.status(500).json({ error: err.message });
    } finally {
        client.release();
    }
});

app.delete("/users/:id", async (req: Request, res: Response) => {
    const token = req.headers.authorization?.split(" ")[1];
    if (!token) return res.status(401).json({ error: "No token" });
    try {
        const payload = jwt.verify(token, JWT_SECRET) as MyJwtPayload;
        if (!payload.roles.includes("admin")) return res.status(403).json({ error: "Forbidden" });

        const { id } = req.params;
        if (id === payload.id) return res.status(400).json({ error: "Không thể tự xóa tài khoản quản trị đang đăng nhập" });
        await pool.query("DELETE FROM users WHERE id=$1", [id]);
        res.json({ success: true });
    } catch (err: any) {
        res.status(500).json({ error: err.message });
    }
});

const port = process.env.PORT || 3001;
app.listen(port, () => console.log(`Auth Service (THPT 2018) ready on ${port}`));
