# Ma Sói ChatGPT

Game Ma Sói multiplayer bằng tiếng Việt, tách riêng khỏi repository cũ
`prokoyeu546/masoiclb`.

## Kiến trúc production

- Frontend: Next.js 16, React 19, TypeScript.
- Hosting frontend và API proxy: Vercel.
- Backend luật game: Cloudflare Worker đang chạy cùng bản Ma Sói Online hiện tại.
- Database: Cloudflare D1.
- Đồng bộ phòng: polling 1,5 giây theo mã phòng. Không có WebSocket server.
- Xác thực: token phòng ngẫu nhiên do backend cấp; không dùng OAuth.
- Package manager: npm.

Trình duyệt chỉ gọi `/api/game` cùng origin trên Vercel. Route này chuyển tiếp
server-side tới backend Cloudflare, vì vậy token phòng không bị đưa vào URL và
trình duyệt tại Việt Nam không cần truy cập trực tiếp tên miền `chatgpt.site`.

Toàn bộ mã backend Cloudflare, schema D1, migration và kiểm thử gốc nằm trong
thư mục [`cloudflare-backend`](./cloudflare-backend).

## Chạy local

Yêu cầu Node.js 20.9 trở lên.

```bash
cp .env.example .env.local
npm ci
npm run dev
```

Mở `http://localhost:3000`.

## Kiểm tra

```bash
npm run check
```

Lệnh này chạy ESLint, TypeScript, kiểm thử luật game và production build.

## Cấu hình Vercel

- Framework Preset: Next.js
- Root Directory: `.`
- Install Command: `npm ci`
- Build Command: `npm run build`
- Output Directory: để trống để Vercel tự nhận `.next`
- Function region: Singapore (`sin1`)

Biến môi trường bắt buộc:

| Tên | Môi trường | Phạm vi | Giá trị |
| --- | --- | --- | --- |
| `GAME_BACKEND_ORIGIN` | Production, Preview, Development | Chỉ server | `https://ma-soi-online.sh1no.chatgpt.site` |

Biến này không có tiền tố `NEXT_PUBLIC_` và không xuất hiện trong bundle
frontend.

## Lưu ý vận hành

Backend và dữ liệu vẫn do deployment Cloudflare hiện tại xử lý. Không xóa hoặc
đóng Site backend khi bản Vercel đang hoạt động. Nếu sau này chuyển database và
backend sang dịch vụ khác, chỉ cần đổi `GAME_BACKEND_ORIGIN` sau khi backend mới
đã được kiểm thử đầy đủ.
