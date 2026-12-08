# Cài đặt bản VPS (https://hanzi-khang.duckdns.org)

Bản VPS = site tĩnh `web/` + API Go nhỏ (`server/`) lưu việc "đã dịch xong" của từng bài tập dịch. Caddy bảo vệ **cả site** bằng basic auth; API chỉ nghe `127.0.0.1:8091`. GitHub Pages vẫn chạy như cũ, công khai, không có tính năng đánh dấu (web tự ẩn khi `/api` không có).

Mỗi bước ghi rõ chạy ở đâu: **[MAC]** (máy bạn, trong thư mục repo) hoặc **[VPS]** (`ssh pokepoke`). Quy ước theo pokepoke-backend: user riêng `hanzi`, `/opt/hanzi`, `/etc/hanzi`, `/var/lib/hanzi`, `/srv/hanzi`, file Caddy riêng `/etc/caddy/sites/hanzi.caddy`, log `/var/log/caddy/hanzi.access.log`, cổng 8091.

## 0. Điều kiện

- **[VPS]** Caddy đang chạy và `/etc/caddy/Caddyfile` đã là bản mới của pokepoke-backend (D11) chỉ có `import sites/*.caddy`. Nếu chưa, **dừng ở đây**: bước 8 sẽ không có tác dụng.

```sh
# [VPS] xác nhận root Caddyfile có dòng import sites/*.caddy (nếu không có thì làm D11 trước)
grep -n 'import sites' /etc/caddy/Caddyfile
# [VPS] xác nhận DNS trỏ đúng VPS (phải ra 221.121.0.96)
dig +short hanzi-khang.duckdns.org
# [VPS] cổng 80/443 phải mở (Let's Encrypt cần 80 để xác thực)
sudo ufw status
```

## 1. Tạo user hệ thống `hanzi`

```sh
# [VPS] user hệ thống, không đăng nhập được, không có home: API chạy với quyền tối thiểu
sudo useradd --system --no-create-home --shell /usr/sbin/nologin hanzi
```

## 2. Tạo thư mục

```sh
# [VPS] nơi đặt binary API theo từng bản (root sở hữu; hanzi chỉ cần đọc/chạy)
sudo install -d -m 755 -o root -g root /opt/hanzi /opt/hanzi/releases
# [VPS] nơi đặt site tĩnh theo từng bản (Caddy chạy bằng user caddy, chỉ cần đọc nên 755 là đủ)
sudo install -d -m 755 -o root -g root /srv/hanzi /srv/hanzi/site /srv/hanzi/site/releases
# [VPS] thư mục chứa file SQLite: chỉ user hanzi đọc/ghi
sudo install -d -m 750 -o hanzi -g hanzi /var/lib/hanzi
# [VPS] thư mục cấu hình (chứa env); root sở hữu, hanzi không cần đọc vì systemd đọc env bằng root
sudo install -d -m 755 -o root -g root /etc/hanzi
# [VPS] đảm bảo thư mục log của Caddy tồn tại (đã có từ D02, lệnh này vô hại)
sudo install -d -m 755 -o caddy -g caddy /var/log/caddy
```

## 3. File cấu hình môi trường của API

```sh
# [MAC] đẩy file mẫu lên VPS
scp deploy/hanzi.env.example pokepoke:/tmp/hanzi.env
# [VPS] cài thành /etc/hanzi/hanzi.env, root:root 600 (không chứa bí mật, nhưng giữ chặt cho nhất quán)
sudo install -m 600 -o root -g root /tmp/hanzi.env /etc/hanzi/hanzi.env && rm /tmp/hanzi.env
# [VPS] xem lại: ADDR=127.0.0.1:8091 và DB_PATH=/var/lib/hanzi/hanzi.db
sudo cat /etc/hanzi/hanzi.env
```

## 4. File tài khoản basic auth (KHÔNG nằm trong repo)

Repo này công khai nên hash mật khẩu chỉ tồn tại trên VPS, trong `/etc/caddy/hanzi-users.caddy`. File `sites/hanzi.caddy` chỉ `import` file này bên trong khối `basic_auth`.

```sh
# [VPS] gõ mật khẩu vào biến P: -s không hiện ký tự, -r giữ nguyên dấu \, -p hiện câu hỏi; không vào lịch sử shell
read -rsp 'Mật khẩu web hanzi: ' P; echo
# [VPS] băm bcrypt ngay trong lệnh (không cần copy hash) rồi ghi MỘT dòng "khang <hash>"; 2>/dev/null bỏ bản hash mà caddy in thêm ra stderr; tee ghi bằng quyền root, >/dev/null để không in ra màn hình
printf 'khang %s\n' "$(caddy hash-password --plaintext "$P" 2>/dev/null)" | sudo tee /etc/caddy/hanzi-users.caddy >/dev/null; unset P
# [VPS] root ghi, nhóm caddy đọc, người khác không đọc được: Caddy (user caddy) cần đọc khi nạp cấu hình
sudo chown root:caddy /etc/caddy/hanzi-users.caddy && sudo chmod 640 /etc/caddy/hanzi-users.caddy
# [VPS] xem lại định dạng (đúng: "khang $2a$14..."), chỉ in 7 ký tự đầu của hash
sudo awk '{print $1, substr($2,1,7) "..."}' /etc/caddy/hanzi-users.caddy
```

Mật khẩu chỉ nằm trong biến `P` của phiên đó (đã `unset` ngay sau khi dùng); lệnh `caddy hash-password --plaintext` truyền mật khẩu qua tham số nên thoáng hiện trong danh sách tiến trình của VPS (máy một người dùng nên chấp nhận được).

Muốn đổi mật khẩu: **[VPS]** chạy lại hai lệnh `read` và `printf ... | sudo tee` ở trên (chmod/chown giữ nguyên), rồi `sudo systemctl reload caddy`.

## 5. Cài unit systemd

```sh
# [MAC] đẩy unit lên VPS
scp deploy/hanzi-api.service pokepoke:/tmp/hanzi-api.service
# [VPS] cài vào thư mục unit của systemd
sudo install -m 644 -o root -g root /tmp/hanzi-api.service /etc/systemd/system/hanzi-api.service && rm /tmp/hanzi-api.service
# [VPS] kiểm tra cú pháp unit (cảnh báo thiếu /opt/hanzi/current/hanzi-api là bình thường trước lần deploy đầu)
systemd-analyze verify /etc/systemd/system/hanzi-api.service
# [VPS] cho systemd đọc lại unit mới
sudo systemctl daemon-reload
```

## 6. Deploy lần đầu

```sh
# [MAC] cần Go, python3, ssh/scp. Script build binary (linux/amd64 tĩnh), đóng gói web/, đẩy lên VPS,
# rồi MỘT phiên ssh sudo (nhập mật khẩu sudo một lần) cài + đổi symlink current/previous + restart API.
# Cuối cùng hỏi tài khoản basic auth (bước 4) để smoke test. Có thể đặt trước: HANZI_AUTH=khang:matkhau (chỉ trong shell, đừng ghi vào file).
deploy/deploy.sh
# [MAC] muốn thử không đụng VPS: DRY_RUN=1 deploy/deploy.sh   | cho phép cây thư mục chưa commit: ALLOW_DIRTY=1 deploy/deploy.sh
```

Lần đầu `systemctl restart` sẽ khởi động API (chưa `enable`). Smoke lần này có thể báo lỗi 401/502 vì Caddy chưa nạp site (bước 8): bình thường, làm tiếp bước 7-8 rồi chạy lại `deploy/deploy.sh <version>` hoặc kiểm tra tay ở bước 9.

```sh
# [VPS] API chạy chưa? (không cần auth vì đi thẳng cổng nội bộ)
curl -s http://127.0.0.1:8091/api/health   # {"status":"ok"}
```

## 7. Bật API chạy cùng máy

```sh
# [VPS] tự khởi động khi reboot
sudo systemctl enable hanzi-api
# [VPS] trạng thái phải là active (running)
systemctl status hanzi-api --no-pager
```

## 8. Cài site Caddy

```sh
# [MAC] đẩy file site lên VPS
scp deploy/hanzi.caddy pokepoke:/tmp/hanzi.caddy
# [VPS] cài thành file riêng của app (root Caddyfile chỉ import sites/*.caddy)
sudo install -d -m 755 /etc/caddy/sites
sudo install -m 644 -o root -g root /tmp/hanzi.caddy /etc/caddy/sites/hanzi.caddy && rm /tmp/hanzi.caddy
# [VPS] không in thay đổi nào là chuẩn định dạng
caddy fmt --diff /etc/caddy/sites/hanzi.caddy
# [VPS] kiểm tra toàn bộ cấu hình bằng user caddy (để mở được file log và file users); phải in "Valid configuration"
sudo -u caddy caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
# [VPS] nạp cấu hình mới không ngắt kết nối đang có; cấu hình lỗi thì Caddy giữ cấu hình cũ
sudo systemctl reload caddy
# [VPS] tìm "certificate obtained successfully" cho hanzi-khang.duckdns.org
journalctl -u caddy -n 50 --no-pager
```

## 9. Kiểm tra (DoD)

```sh
# [MAC] HTTPS hợp lệ (không cần -k) và chưa đăng nhập thì bị chặn: phải ra 401
curl -sSI https://hanzi-khang.duckdns.org/ | head -n 1
# [MAC] có mật khẩu thì 200 (nhập mật khẩu khi được hỏi)
curl -sS -o /dev/null -w '%{http_code}\n' -u khang https://hanzi-khang.duckdns.org/
# [MAC] API qua Caddy trả JSON {"done":{...}}
curl -sS -u khang https://hanzi-khang.duckdns.org/api/translation-progress
# [MAC] cert: issuer Let's Encrypt, còn hạn
echo | openssl s_client -connect hanzi-khang.duckdns.org:443 -servername hanzi-khang.duckdns.org 2>/dev/null | openssl x509 -noout -issuer -dates
# [VPS] cổng 8091 chỉ nghe 127.0.0.1 (không được thấy 0.0.0.0:8091 hay *:8091)
ss -tln | grep 8091
# [VPS] access log là JSON và không có header Authorization
sudo tail -n 1 /var/log/caddy/hanzi.access.log
```

Trên trình duyệt: mở https://hanzi-khang.duckdns.org/translation-exercises/, đăng nhập, mở một bài, bấm **Đánh dấu đã dịch xong**, tải lại trang (vẫn còn dấu), về danh sách thấy "Đã dịch xong", bấm **Bỏ đánh dấu**. Trên GitHub Pages cùng trang đó phải trông như cũ, không có nút.

```sh
# [VPS] sống sót qua reboot: sau khi máy lên lại, lặp lại các kiểm tra ở trên (nhất là dấu "đã dịch xong" vẫn còn)
sudo reboot
```

## Việc thường ngày

```sh
# [MAC] cập nhật web/API sau khi commit
deploy/deploy.sh
# [MAC] lỗi thì quay về bản trước (chạy lại lần nữa = tiến lên lại)
deploy/deploy.sh --rollback
# [MAC] dùng lại một bản đã có trên VPS
deploy/deploy.sh <version>
```

Giữ 5 bản mới nhất cùng bản đang `current`/`previous`. Dữ liệu SQLite nằm ngoài các bản (`/var/lib/hanzi/hanzi.db`) nên không mất khi deploy/rollback. Sao lưu: `sudo cp /var/lib/hanzi/hanzi.db ~/hanzi.db.bak` (đủ cho dữ liệu nhỏ này).

## Xử lý sự cố

- **Không lấy được cert**: **[VPS]** `journalctl -u caddy -n 100`. Kiểm tra `dig +short hanzi-khang.duckdns.org` ra `221.121.0.96`, cổng 80/443 mở ở nhà cung cấp và `ufw`.
- **`caddy validate` báo không đọc được `/etc/caddy/hanzi-users.caddy`**: file phải `root:caddy` và `640`; chạy validate bằng `sudo -u caddy`. Thiếu file thì bước 8 chưa làm được.
- **Đăng nhập luôn 401**: **[VPS]** tạo lại file users bằng hai lệnh ở bước 4 (file đúng phải là một dòng `user hash`, hash bắt đầu `$2a$`), rồi `sudo systemctl reload caddy`.
- **Trang web 502 ở `/api/...`**: API không chạy. **[VPS]** `systemctl status hanzi-api`, `journalctl -u hanzi-api -n 50 --no-pager`. Hay gặp: thiếu `/etc/hanzi/hanzi.env` (API thoát và nói rõ biến nào thiếu), `/var/lib/hanzi` sai owner, chưa deploy lần nào (thiếu `/opt/hanzi/current/hanzi-api`).
- **Web không hiện nút đánh dấu**: **[MAC]** mở DevTools > Network xem `/api/translation-progress`; chỉ khi nó trả 200 JSON thì tính năng mới hiện (trên GitHub Pages và khi chạy `run_web_local.py` luôn ẩn là đúng).
- **Hết RAM** (VPS ~1 GB, unit giới hạn `MemoryMax=64M`): **[VPS]** `systemctl status hanzi-api` sẽ ghi bị OOM-kill; API này dùng rất ít nên thường là dấu hiệu lỗi khác.
- **Smoke thất bại sau deploy**: **[MAC]** `deploy/deploy.sh --rollback`, rồi xem log như trên.
- **[MAC]/[VPS] Cập nhật Caddy site**: sửa `deploy/hanzi.caddy`, lặp lại bước 8.
