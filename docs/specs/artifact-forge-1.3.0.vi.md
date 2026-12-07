# Lò rèn sau boss — Đề xuất tôi luyện Artifact 1.3.0

Nhánh hiện có Forge và đủ 101 Artifact gốc. Có 70 hồ sơ +1 và 31 món loại khỏi Forge. Các phép đối chiếu cũ được đo trước lượt duyệt Artifact mới nhất. Quy tắc Artifact gốc: [Làm lại Artifact](artifact-rework-1.3.0.vi.md); [review từng món](artifact-review-1.3.0.vi.md). Danh mục gốc101 ID, phân bố độ hiếm và lượt bỏ chỉ số giữ nguyên.

<!-- docs:intent-begin -->
Các quy tắc của Lò rèn bên dưới đã được duyệt. 70 hồ sơ lên bậc được khai báo, bao gồm giới hạn kích hoạt riêng ở +1 khi có.

## Luồng chơi và mặc định thiết kế

Lò rèn là phòng an toàn sau khi thắng boss hoàn tầng ở mốc, trước khi sang tầng kế. Phòng xuất hiện chắc chắn khi thắng hợp lệ, không phải event ngẫu nhiên thay một phòng khác. Có thể bỏ qua. Thành công biến đúng một bản sao Artifact được chọn thành **Tempered +1**, tăng20–30% tổng đóng góp Artifact trên ngân sách gộp chỉ số/cơ chế. Độ hiếm, ID nội dung gốc, tên/lore và giới hạn nguồn nhận không đổi; không phải thăng Common lên Rare.

| Quyết định | Quy tắc |
|---|---|
|Mẫu số danh mục|Danh mục thiết kế hiện tại101, không phải danh mục phát hành59|
|Tỷ lệ không nâng|Tổng 31/101, gồm 8 Cursed, 1 món cần cốt truyện và 22 món khóa khác; 70 hồ sơ +1.|
|Bậc thường trực|Mỗi bản sao có bậc0 hoặc1; không+2 hoặc nhân sức mạnh sau nhiều lần thành công|
|Số lần mỗi lò|Cả đội dùng chung một lần thử cho một bản sao; thành công, thất bại thường và phá hủy đều tiêu lần này|
|Nguyên liệu bắt buộc|Chọn coin theo tier mục tiêu (25/35/50/75) HOẶC một Artifact khác cùng tier; tiêu ở mọi kết quả đã chốt, không trả cả hai|
|Thử lại|Thất bại thường giữ bậc0 nên có thể thử ở lò hợp lệ sau; không thử lại ngay tại đây|
|Giữ bậc|Giữ qua phòng/tầng và lưu game trong run này, kể cả tháo/trang bị lại; mất cùng bản sao/run, không phải tiến trình tài khoản|

Một lần thử giới hạn việc lặp mà không âm thầm hạ xác suất thành công đã yêu cầu. Mặc định số lần/bậc tối đa và mức coin cụ thể là lựa chọn thiết kế có thể review; hai cách trả nguyên liệu là yêu cầu người dùng. Không thêm chỉ số cho món chỉ cơ chế; không tự tăng mọi thành phần của bộ nhiều chỉ số.

## Vị trí phòng và thứ tự chuyển cảnh hiện tại

Code hiện tại phân biệt loại phòng với tier địch: `src/data/floor.ts` chọn boss theo chu kỳ boss cấu hình, nhưng `src/data/floorPatterns.ts` gắn phòng trấn cuối mọi tầng là `boss` kể cả chứa Elite. Phải kiểm tra thắng boss hoàn tầng VÀ đúng mốc boss thực; chỉ kiểm tra room.type là sai. Quái tier boss trong event, phần thưởng dùng bảng boss hoặc thắng Elite không đúng mốc không tạo lò rèn.

1. Hoàn tất chiến đấu thực, thay đổi sinh tồn thường, EXP, loot, hàng đợi chọn Artifact và phần tiếp nối nhật ký theo giao dịch thắng hiện tại.
2. Xử lý điềm báo mốc tầng/nhật ký/memory cùng lời mời camp/phản hồi sau thắng thường đúng một lần; giữ lưu nhật ký khi hoàn tầng và dọn chiến đấu. Không tạo lời mời camp thứ hai khi vào/rời lò.
3. Tạo và vào phòng lò rèn sau boss duy nhất của phiên bản tầng đó; không chạy lại giao dịch thưởng hoặc thắng.
4. Xem/thử rèn hoặc rời đi. Hoàn tất phòng lò đúng một lần rồi theo đường chuyển tầng/checkpoint kết thúc sẵn có.

Checkpoint kết thúc ở tầng100 vẫn chạy trước khi tạo tầng101; nếu đủ điều kiện, ghé lò trước khi yêu cầu chuyển đó. Khi gameOver kết thúc đã chốt, không mở lò hoặc tầng mới. Thắng Founder120 hiện có thể tiếp tục sang121 và trận boss được chèn vào phòng vào tầng; không tự coi là kết thúc chỉ vì archetype mang tên finalBoss. Gắn dịch vụ với phòng chiến đấu thực sự thắng/giao dịch hoàn tầng, gồm thắng có kịch bản ở120 khi còn tiếp tục, không chỉ trấn cuối được sinh. Trận tương lai có thể từ chối rõ trong dữ liệu; giữ ngữ nghĩa truyện/tiếp tục đã khai báo, không kiểm tra ID nội dung trong engine. Không có lò sau thua, chạy thoát, bỏ trấn hoặc chuyển thanh HP boss giữa trận.

Biểu diễn bằng phòng dịch vụ sau boss thực, có lưu trạng thái trên tầng vừa vượt, nằm ngoài FloorGraph phiêu lưu thường. Phòng có ID phiên bản riêng và ngữ cảnh vị trí dịch vụ đang hoạt động; không phải chính tầng6 hoặc event ngẫu nhiên thường. Hiện lớp dịch vụ/bản đồ nối với nguồn boss thực đã thắng, không thêm nút/cạnh vào đồ thị đường thường hoặc đổi kiểm tra một boss cuối/số phòng của nó. Giữ currentRoomId phiêu lưu nguồn hợp lệ; dùng bộ phân giải phòng dịch vụ thay vì đưa ID mới vào getRoom(floor,…). Boss có kịch bản ở phòng vào tầng có thể dẫn tới dịch vụ mà không tạo lối ra sinh màn thứ hai không hợp lệ. Dịch vụ chỉ tiếp tục qua đường chuyển tầng sẵn có khi hoàn tất; không thêm đường tắt trước thắng, cửa vào, chu trình, phòng thưởng hoặc đường quay vào nhánh phiêu lưu chưa vượt. Tạo/vào lại/tải không thêm phòng dịch vụ thứ hai.

Bộ xử lý vào dịch vụ riêng bỏ qua hành vi vào lần đầu của moveToRoom/enterRoom thường: không hao10 Satiety do rơi vào nhánh mặc định, hao Faith lần đầu, hồi HP/MP boon theo phòng hoặc tiêu số phòng phước lành. Bản thân dịch vụ không cho chiến đấu, EXP, coin loot, hồi khi nghỉ hoặc nạp tài nguyên tự động và không có hao Satiety/Faith cơ bản. Tuy nhiên đây là phòng thật hoàn tất một lần: hook hoàn tất phòng không chiến đấu được chỉ rõ vẫn chạy. Cụ thể Traveler's Ration có thể hồi một lần cho người mang đại diện khi Satiety>=50 theo quy tắc hiện có; dưới50 thì giảm20% lượng hao cơ bản bằng không của phòng vẫn bằng không. Không bịa ngoại lệ lò để âm thầm tắt Artifact này hoặc phát lại hoàn tất khi mở lại màn hình kết quả. Đồng hồ/proc Artifact chỉ chiến đấu vẫn đóng băng.

## Nguyên liệu bắt buộc: chọn coin hoặc một Artifact cùng tier

Mỗi lần thử phải trả đúng một trong hai phương án loại trừ nhau. Dùng **độ hiếm gốc** của mục tiêu, không dùng bậc rèn, độ sâu tầng hoặc hậu tố+1 sau đó. Người chơi chọn cách trả; game không tự hiến tế bản khác đang trang bị hoặc thu coin sau khi đã trả vật liệu.

| Tier mục tiêu | Phí coin | Phương án thay thế |
|---|---:|---|
|Common|25|Một bản sao Artifact Common khác|
|Rare|35|Một bản sao Artifact Rare khác|
|Unique|50|Một bản sao Artifact Unique khác|
|Epic|75|Một bản sao Artifact Epic khác|

Mức phí khởi điểm bằng nửa giá mua Merchant hiện tại50/70/100/150 trong data/balance-config.json events.merchantPriceCoins. Soạn bảng phí Forge riêng trong dữ liệu cân bằng; thay giá Merchant về sau không được âm thầm đổi phí Forge. Mọi phí dùng coin chung của đội hiện có, không thêm tiền tệ, quặng hoặc công thức.

### Trả coin

Khi chốt, yêu cầu coin đội>=phí tier mục tiêu đã cấu hình, sau đó trừ đúng phí một lần. Có đúng đủ tiền vẫn hợp lệ và còn không; không cho coin âm hoặc trả thiếu. Phần thưởng coin boss đã chốt được sử dụng. Thiếu coin chỉ khóa cách trả này, không khóa cách trả Artifact hoặc rời phòng.

### Trả Artifact

Tiêu hao đúng một bản sao Artifact khác thực sự sở hữu, tháo được và đang trang bị trên thành viên còn sống:

- Độ hiếm gốc phải bằng đúng mục tiêu. Không thay bằng tier cao/thấp và không gộp nhiều bản tier thấp.
- ID bản sao nguyên liệu phải khác ID bản sao mục tiêu. Được cùng danh tính gốc nếu có hai bản sao riêng, kể cả trên hai người mang.
- Cursed, món cần cốt truyện và bản không thể tháo theo quy tắc khác không bao giờ làm nguyên liệu; rèn không bỏ qua ép trang bị/tháo hoặc bảo vệ kết thúc.
- Danh tính thường khác trong30 món bị khóa nâng vẫn có thể làm nguyên liệu nếu đạt các quy tắc này. Điều kiện mục tiêu và điều kiện nguyên liệu là hai bộ lọc riêng.
- Cho phép nguyên liệu bậc0 hoặc+1, có xem trước bậc/giá trị rõ; tiêu+1 không chuyển bậc, tăng xác suất, trả phần dư hoặc tính thành nhiều nguyên liệu.
- Lời chào hàng, lịch sử hiển thị thưởng, lựa chọn thưởng chưa giải quyết, đồ người đã chết và chính mục tiêu không phải kho nguyên liệu. Giải quyết nhận thưởng trước; không bịa túi Artifact tồn tại lâu dài.

Người mang nguyên liệu mất đóng góp và ô của nó trống ở mọi kết quả đã chốt. Ô mục tiêu giữ món khi thành công/thất bại thường và cũng trống khi phá hủy. Vì vậy nhánh phá hủy khi trả Artifact xóa HAI bản sao riêng: nguyên liệu và mục tiêu. Khi trả coin, nhánh này chỉ xóa mục tiêu được chọn. Phải hiển thị khác biệt đó trước xác nhận.

### Tiêu hao và kết quả

Cả hai cách giữ đúng50% thành công,45% mục tiêu nguyên vẹn,5% mục tiêu bị phá. Nguyên liệu trả bị tiêu ở CẢ ba kết quả khi đã chốt; thất bại thường không hoàn coin hoặc khôi phục nguyên liệu và tiêu cơ hội lò duy nhất. Trả Artifact không thu coin thêm. Xem, đổi cách trả, hủy, mất tính hợp lệ hoặc thiếu tài nguyên trước chốt không tiêu gì và không roll kết quả.

Chọn cách trả không đổi khóa RNG Forge hoặc roll lại; chuyển phương án không phải cơ hội thứ hai. Biên nhận đã lưu ghi loại trả, đúng phí/tier hoặc ID bản sao/danh tính/bậc/người mang nguyên liệu đã tiêu, bản sao mục tiêu, kết quả và trạng thái cơ hội. Vẫn phải giải thích được nguyên liệu đã tiêu sau khi bản sao không còn trong registry. Không chạy event hiến tế nghi lễ, roll thưởng hoặc tác động bộ đếm truyện của nó khi trả nguyên liệu; giao dịch Forge có mục đích riêng.

## Một lần roll, ba kết quả loại trừ nhau

| Số nguyên đã lưu | Kết quả | Xác suất | Artifact sau đó |
|---|---|---:|---|
|0–49|Thành công|50%|Đúng bản sao được chọn lên+1; nguyên liệu trả bị tiêu|
|50–94|Thất bại thường|45%|Giữ nguyên bản sao bậc0; nguyên liệu trả bị tiêu|
|95–99|Phá hủy|5%|Xóa vĩnh viễn đúng bản sao được chọn; nguyên liệu trả cũng bị tiêu|

5% là xác suất tuyệt đối mỗi lần thử, không phải5% của các lần thất bại; không roll lần hai sau thành công. Tổng phải bằng100. Lần thử hợp lệ đã xác nhận luôn tiêu một cơ hội bất kể kết quả. Xem, hủy xác nhận hoặc chọn bản sao không hợp lệ không tiêu gì và không roll. Khi đã chốt, người chơi xác nhận đã xem kết quả đã lưu, không còn là quyết định có thể hủy. Phá hủy không cho coin, bồi thường, phế liệu hoặc thay thế.

## Điều kiện: 31 danh tính bị khóa

Tổng 31 món đã tính cả nhóm bắt buộc. Từ chối Cursed hoặc cần cốt truyện kể cả khi có hồ sơ nâng do lỗi dữ liệu. Cần cốt truyện nghĩa là có vai trò tiến trình/kết thúc thực, không phải chỉ có lore hoặc được event nhắc; nếu không gần như mọi Artifact cũ đều được bảo vệ. Waystone Shard hiện được nhận diện bằng vai trò kết thúc. Cờ cần truyện tương lai luôn ưu tiên hơn chỉ tiêu số lượng; không mở một món truyện chỉ để giữ đúng phần trăm.

| Nhóm | Số món | Cơ sở |
|---|---:|---|
|Cursed|8|Loại trừ bắt buộc từ người dùng|
|Cần cốt truyện|1|Waystone Shard; loại trừ bắt buộc từ người dùng|
|Món chuyên build|9|Không đóng băng hồ sơ+1 trước khi hoàn thiện cơ chế gốc|
|Loại trừ cấu trúc/cân bằng|13|Chủ đích không nâng; lý do bên dưới|
|Tổng khóa|31|30.7% của 101|
|Nâng được|70|69.3% của 101|

Mọi khóa và hồ sơ nâng cuối đã duyệt là dữ liệu danh mục rõ ràng; bảng phạm vi ứng viên bên dưới không thay thế hồ sơ số đã hiệu chỉnh. Thiếu hồ sơ mặc định không khả dụng, đồng thời báo lỗi soạn nội dung nếu có ID chưa được phân loại. Món chưa chốt vẫn khóa đến khi review riêng hồ sơ và cập nhật số loại trừ, không phải cấm ngẫu nhiên30% lúc chơi. Danh sách danh tính dự kiến hợp lệ ổn định trong run; hồ sơ số cuối còn phải đạt cổng hiệu chỉnh giá trị toàn món trước phát hành. Bản sao đã+1 còn bị khóa theo trạng thái riêng dù danh tính gốc nằm trong71 món.

### Danh sách khóa

| Artifact | ID | Lý do |
|---|---|---|
| Blackened Locket | `blackened-locket` | Cursed: luôn bị cấm. |
| Shackle of Hunger | `shackle-of-hunger` | Cursed: luôn bị cấm. |
| Unstable Core | `unstable-core` | Cursed: luôn bị cấm. |
| Heavy Guilt | `heavy-guilt` | Cursed: luôn bị cấm. |
| Famine Cup | `famine-cup` | Cursed: luôn bị cấm. |
| Leaden Mantle | `leaden-mantle` | Cursed: luôn bị cấm. |
| Borrowed Breath | `borrowed-breath` | Cursed: luôn bị cấm. |
| Festering Reliquary | `festering-reliquary` | Cursed: luôn bị cấm. |
| Waystone Shard | `waystone-shard` | Vai trò kết thúc bắt buộc; không đặt nguy cơ phá hủy. |
| Warden's Key | `wardens-key` | Giữ cơ chế chuyên build. Không nâng cấp qua lò. |
| Binding Spool | `binding-spool` | Giữ cơ chế chuyên build. Không nâng cấp qua lò. |
| Choirmaster's Baton | `choirmasters-baton` | Giữ cơ chế chuyên build. Không nâng cấp qua lò. |
| Torn Ritual Page | `torn-ritual-page` | Giữ cơ chế chuyên build. Không nâng cấp qua lò. |
| Worn Chalk Stub | `worn-chalk-stub` | Giữ cơ chế chuyên build. Không nâng cấp qua lò. |
| Threshold Salt Pouch | `threshold-salt-pouch` | Giữ cơ chế chuyên build. Không nâng cấp qua lò. |
| Pallbearer's Chain | `pallbearers-chain` | Giữ cơ chế chuyên build. Không nâng cấp qua lò. |
| Mirrored Buckle | `mirrored-buckle` | Giữ cơ chế chuyên build. Không nâng cấp qua lò. |
| Dead King's Standard | `dead-kings-standard` | Giữ cơ chế chuyên build. Không nâng cấp qua lò. |
| Featherweight Boots | `featherweight-boots` | Giữ bộ so SPD/hình phạt cố định; không đổi điểm gãy chỉ số qua Forge trong phiên bản này. |
| Surgeon's Hook | `surgeons-hook` | Bảo vệ quy tắc stack thứ sáu cá nhân/trần chung năm cùng trần kéo dài/nhịp đã chốt. |
| Bloodthirsty Blade | `bloodthirsty-blade` | Tăng lượng phải hồi trọn sẽ nâng ngưỡng HP thiếu và có thể làm mất lần dùng vốn hợp lệ; không thêm nhánh hồi dự phòng. |
| Clock Without Hands | `clock-without-hands` | Giữ kinh tế kết hợp hồi nhiều skill/chi phí cố định, không mở rộng qua nâng trang bị vĩnh viễn trong run. |
| Second-Hand Dial | `second-hand-dial` | Giữ ngân sách sát thương nền liên tục cộng phần có điều kiện như một bộ chỉ cơ chế hoàn chỉnh. |
| Oathkeeper's Buckle | `oathkeepers-buckle` | Giữ hợp đồng lá chắn aggro cao nhất/HP hiện tại cùng cổng vòng/phòng trong phiên bản này. |
| Cracked Bloodstone | `cracked-bloodstone` | Giữ hiến tế MP/chuyển lá chắn chính xác và trần ngoại lệ; Forge không đổi đánh đổi tài nguyên. |
| Knotted Red Thread | `knotted-red-thread` | Giữ số lần hủy chắc chắn dạng rời rạc; thêm một lần hủy tạo bước nhảy lớn về ngân sách khắc chế. |
| Bitter Root Charm | `bitter-root-charm` | Tiện ích chính là tự tẩy trạng thái rời rạc; không coi tăng hồi phụ là bậc tẩy mới. |
| Grave Salt Vial | `grave-salt-vial` | Giữ ổn định danh sách tẩy buff, loại trừ trạng thái được bảo vệ và nhịp kích hoạt. |
| Alchemist's Stopcock | `alchemists-stopcock` | Giữ khuếch đại vật phẩm/kinh tế tài nguyên trong ngân sách bậc gốc. |
| Stitched Purse | `stitched-purse` | Không tăng lạm phát coin toàn run khi giá trị ô trang bị kinh tế gốc còn cần review. |
| Traveler's Ration | `travelers-ration` | Giữ kinh tế Satiety/hồi phục theo phòng không cộng dồn toàn đội cùng hai nhánh ngưỡng. |

## Mục tiêu hiệu chỉnh trước đây: 20–30% giá trị toàn món

> Phần này ghi lại mục tiêu thiết kế trước đây, không phải điều kiện duyệt các hồ sơ hiện tại. Giữ nguyên thông số đã chốt; phép đo cũ không xác nhận cân bằng của cơ chế mới.

**Artifact sau nâng phải hướng tới120–130% tổng đóng góp gốc, tính CẢ bộ chỉ số tĩnh VÀ mọi phần hữu ích của cơ chế. Mục tiêu thiết kế mặc định là125%.** Đây là tăng giá trị tương đối, không phải cộng20–30 điểm phần trăm vào xác suất hoặc hệ số sát thương. Đo phần đóng góp của Artifact, không phải tăng20–30% toàn bộ HP/sát thương nhân vật hay đầu ra cả đội.

Gọi `V0 = Vstats0 + Vmechanism0 + Vinteraction0` và `V1 = Vstats1 + Vmechanism1 + Vinteraction1`, đo trên cùng build/tình huống tham chiếu được ghi rõ. Yêu cầu `1.20 <= V1 / V0 <= 1.30` trên tập hiệu chỉnh có trọng số cho lối dùng dự định; ưu tiên125%. Tính trần thực, làm tròn, thời gian hiệu lực, mục tiêu hợp lệ và mức hợp class/đội trước khi định giá đóng góp. Tẩy/né chắc chắn, lợi thế chủ động hoặc lượt dùng được tiết kiệm KHÔNG có giá trị bằng không chỉ vì thiếu hệ số tiện dụng. Tương tác chỉ được đo một lần, không tính lại thành lợi ích miễn phí riêng.

Không có tỷ giá chung giữa Attack, Defense, HP, MP, Fear, lá chắn và một hành động được giữ. Mỗi hồ sơ phải ghi cấp/class/trang bị tham chiếu, địch/trạng thái liên quan, độ dài trận, tần suất kích hoạt, thước đo vai trò và trọng số tình huống/thành phần có cơ sở. Trọng số là giả thuyết thiết kế đến khi được so sánh engine/playtest hỗ trợ; không bịa trọng số chỉ để một bản sửa đạt. Dùng cùng trọng số trước/sau. Trường hợp không hoạt động/giá trị bằng không vẫn phải hiện và tính vào mức khả dụng kỳ vọng; không chia cho không hoặc hứa mọi class/phòng đều nhận20–30%.

### Phân bổ nâng giữa chỉ số và cơ chế

- **Chỉ cơ chế:** dành ngân sách cho đầu ra cơ chế sẵn có; giữ không có bộ chỉ số tĩnh. Không thêm ATK/HP chung để lấp mục tiêu số học.
- **Chỉ chỉ số:** tăng giá trị bộ hiện có như một tổng thể; bộ hai/ba chỉ số được chia mức tăng giữa các chỉ số mà không cần proc.
- **Kết hợp:** tính chỉ số sẵn có VÀ cơ chế đầy đủ. Có thể chia cải thiện cho cả hai hoặc tập trung một phần, nhưng phần giữ nguyên vẫn tính trong V0/V1. Bỏ quy tắc trước đây chỉ nâng một trục. Không mặc định tăng25% một thành phần phụ nhỏ là tăng25% toàn món.
- **Nhiều chỉ số:** tăng25% ba phần đóng góp chỉ số ngang giá trị là tăng25% ngân sách gộp, không phải+75%. Tăng phần chỉ số Artifact cấp, không tăng nền nhân vật. Ví dụ HP cơ bản500 cộng ArtifactHP100 thành HP cơ bản500 cộng ArtifactHP125, tổng625, không phải750; không hồi HP hiện tại khi trang bị/nâng.

Ví dụ ĐƠN VỊ NGÂN SÁCH chuẩn hóa, không phải trọng số đo thực: bậc0 có chỉ số đóng góp40 và cơ chế60 thì toàn món100. Tăng từng phần25% cho50+75=125. Chỉ tăng cơ chế25% cho40+75=115, KHÔNG ĐẠT ngưỡng mới. Ngược lại, dồn cả25 đơn vị thêm vào cơ chế phải tăng60→85, không phải60→75; chỉ hợp lệ nếu hành vi/trần của nó hỗ trợ an toàn.

### Hiệu ứng phi tuyến và rời rạc

Không nhân mọi trường thô với1.25 rồi tuyên bố đạt. Giữ xác suất, cấp, số stack, quy tắc mục tiêu, ý nghĩa điều kiện, loại sát thương, nguồn và tài nguyên thực phải trả, trừ khi một bậc được review riêng cho phép đổi an toàn. Né100% không thành125%. Bỏ/giảm lời nguyền, thêm mục tiêu hoặc giảm CD có thể đổi nhiều hơn sai biệt số học nhìn thấy.

- Thời hạn2→3 tick hoặc số lần phòng2→3 là tăng50% ngân sách cơ hội thô, KHÔNG phải bậc25% thông thường. Hồi CD1→2 là bước nhảy100% thô nhưng có thể vẫn không tiết kiệm lượt dùng thêm sau giảm cuối vòng. Không ví dụ cũ nào trong nhóm này được duyệt theo quy tắc mới.
- Giảm sát thương phi tuyến. Với mức giảm r luôn hợp lệ và các yếu tố khác giống nhau, một thước đo độ bền có thể là giá trị HP hiệu dụng tăng thêm do món `r/(1-r)`. Giảm25% cho một phần ba; tăng25% đóng góp đó cho mức giảm khoảng29.41%, không phải31.25%. Với món kết hợp thực, còn phải tính chỉ số, thời gian hiệu lực và trần giảm sát thương chung40%; ví dụ riêng này không phải hồ sơ món cuối cùng.
- Giảm chi phí, bỏ qua Defense, hồi/hoàn có trần và tương tác chỉ số cần công thức thật cùng kết quả tình huống. Phần trăm soạn lớn hơn nhưng vẫn bị cùng trần thì không có giá trị thêm trong trường hợp đó.
- SPD, hồi CD, thời hạn, tẩy rời rạc và số lần vòng/phòng phải giữ ngữ nghĩa số nguyên hợp lệ. Không làm1.25 lượt lên2 rồi gọi là25%. Nếu không có bản sửa an toàn trong khoảng giá trị toàn món, chưa duyệt hồ sơ phát hành; review rõ một trục sẵn có khác hoặc phân bổ điều kiện nâng, thay vì thêm chỉ số không liên quan hay âm thầm phá khoảng.

Baton cho thấy phải tính toàn bộ gói: MAG S(12,20) đóng góp vào phép thường và sức tấn công lúc sinh summon, còn điều phối là CD3/dài1 và cường độ totem bằng nửa tỷ lệ. Tính cả hai. Hệ số điều phối đề xuất phải suy ra totem đúng một nửa và giữ5 điểm mỗi summon thêm trừ khi chính hệ số sẵn có này được đưa rõ vào phân bổ đã review; không thêm tăng DoT/HoT/xác suất. Không thể chốt bản số cuối chỉ bằng nâng25%→30% rồi bỏ qua MAG.

### Bất biến và cổng duyệt phát hành

Bậc0 đúng bằng spec gốc mới nhất, gồm28 món chỉ cơ chế và bộ hai/ba chỉ số có mục đích. Giữ độ hiếm, nguyên liệu, chi phí, kết quả50/45/5, mặc định một lần thử và phân bổ hiện tại 31 khóa/70 nâng. Bậc không reset lịch sử phòng/CD, hồi tài nguyên hiện tại, thêm loại hiệu ứng mới hoặc khôi phục chỉ số tĩnh đã bỏ. Giữ mọi trần chung, nguồn người mang/bản sao chính xác, yêu cầu còn sống và cách ly nguồn.

Quy tắc giá trị toàn món này thay thế71 bản số một trục trước đó; KHÔNG giữ chúng như số+1 đã duyệt.71 dòng dưới là danh sách phạm vi hiệu chỉnh đầy đủ, không khẳng định đã đo tăng20–30%. Hồ sơ danh mục cuối phải cung cấp ghi đè tham số cụ thể cùng phân rã V0/V1, tình huống áp dụng, kiểm tra số nguyên/trần và kết quả duyệt. Runtime không được rèn bằng hồ sơ số thiếu hoặc chưa duyệt. Đây là cổng kiểm chứng phát hành, không phải âm thầm đổi danh sách dự kiến30% bị khóa lúc chơi; chốt công khai điều kiện nếu ứng viên nào không hiệu chỉnh được.

### Phạm vi hiệu chỉnh của đủ71 danh tính có thể nâng

> Hồ sơ +1 bên dưới phản ánh lượt duyệt Artifact đã chốt. Các kết quả hiệu chỉnh trước đó trong tài liệu được đo trước lượt duyệt này và không xác nhận cân bằng hiện tại. Phần mô tả hiệu ứng lấy trực tiếp từ dữ liệu trò chơi bằng tiếng Anh.

| Artifact | ID | Bậc 0 (mô tả trong game) | Bậc +1 (mô tả trong game) | Trạng thái |
|---|---|---|---|---|
| Iron Gauntlet | `iron-gauntlet` | +8 attack or +20% of base attack, whichever is greater in magnitude. After a physical attack takes enemy HP, gain 20% of base Attack until the end of your next turn (3 per room). | +10 attack or +25% of base attack, whichever is greater in magnitude. After a physical attack takes enemy HP, gain 25% of base Attack until the end of your next turn (3 per room). | Hồ sơ đã triển khai |
| Worn Wooden Shield | `worn-wooden-shield` | Block up to 6% of your base max HP from one enemy single-target hit, within the shared 40% mitigation cap (2-turn cooldown). | Block up to 7.5% of your base max HP from one enemy single-target hit, within the shared 40% mitigation cap (2-turn cooldown). | Hồ sơ đã triển khai |
| Charm of Life | `charm-of-life` | +35 max HP or +22% of base max HP, whichever is greater in magnitude. If unshielded when an enemy attack targets you, gain 15% of your base max HP as a shield before damage. the shield lasts 3 turns (when HP is 40% or lower) (1 per room). | +45 max HP or +27.5% of base max HP, whichever is greater in magnitude. If unshielded when an enemy attack targets you, gain 19% of your base max HP as a shield before damage. the shield lasts 3 turns (when HP is 40% or lower) (1 per room). | Hồ sơ đã triển khai |
| Small Mana Gem | `small-mana-gem` | +18 max MP or +22% of base max MP, whichever is greater in magnitude. After using a skill that spends MP, recover 25% of its actual MP cost (2-turn cooldown). | +22 max MP or +27.5% of base max MP, whichever is greater in magnitude. After using a skill that spends MP, recover 30% of its actual MP cost (2-turn cooldown). | Hồ sơ đã triển khai |
| Sharp Claw | `sharp-claw` | After a basic attack costs an enemy HP, apply Bleeding to the first survivor for 2 ticks. chance by existing stacks (0 upward): 100 / 90 / 80 / 70 / 60% (no cooldown). Deal 10% more direct damage to an enemy with Bleeding (3-turn cooldown). | After a basic attack costs an enemy HP, apply Bleeding to the first survivor for 2 ticks. chance by existing stacks (0 upward): 100 / 90 / 80 / 70 / 60% (no cooldown). Deal 12.5% more direct damage to an enemy with Bleeding (3-turn cooldown). | Hồ sơ đã triển khai |
| Stone of Endurance | `stone-of-endurance` | +25 max HP or +14% of base max HP, whichever is greater in magnitude. At the end of your turn, heal 8% of your base max HP if you have 60% HP or less (when HP is 60% or lower, available from owner turn 2) (4-turn cooldown). | +31 max HP or +17.5% of base max HP, whichever is greater in magnitude. At the end of your turn, heal 10% of your base max HP if you have 60% HP or less (when HP is 60% or lower, available from owner turn 2) (4-turn cooldown). | Hồ sơ đã triển khai |
| Ring of Focus | `ring-of-focus` | +12 max MP or +15% of base max MP, whichever is greater in magnitude. After a basic attack removes enemy HP, recover 5% of your base max MP (2-turn cooldown). | +15 max MP or +18.75% of base max MP, whichever is greater in magnitude. After a basic attack removes enemy HP, recover 6.5% of your base max MP (2-turn cooldown). | Hồ sơ đã triển khai |
| Warrior's Necklace | `warriors-necklace` | +5 defense or +12% of base defense, whichever is greater in magnitude. After an enemy hit costs HP, your next basic attack deals 10 plus 25% of base Attack extra damage; expires after 2 turns (available from owner turn 2) (4-turn cooldown). | +6 defense or +15% of base defense, whichever is greater in magnitude. After an enemy hit costs HP, your next basic attack deals 12 plus 30% of base Attack extra damage; expires after 2 turns (available from owner turn 2) (4-turn cooldown). | Hồ sơ đã triển khai |
| Pendant of Calm | `pendant-of-calm` | +18 max HP or +10% of base max HP, whichever is greater in magnitude. At round end, lose 5 Fear if your Fear is above 70 (when Fear is above 70, only through round 2) (2 per room). | +22 max HP or +12.5% of base max HP, whichever is greater in magnitude. At round end, lose 6 Fear if your Fear is above 70 (when Fear is above 70, only through round 2) (2 per room). | Hồ sơ đã triển khai |
| Cracked Scrying Glass | `cracked-scrying-glass` | +8 magic power or +20% of base magic power, whichever is greater in magnitude. Paid magic attacks deal 35% more direct damage to each enemy at full HP (2 per room). | +10 magic power or +25% of base magic power, whichever is greater in magnitude. Paid magic attacks deal 43.75% more direct damage to each enemy at full HP (2 per room). | Hồ sơ đã triển khai |
| Chipped Cleaver | `chipped-cleaver` | +6 attack or +14% of base attack, whichever is greater in magnitude. When a basic attack kills an enemy, strike another enemy for 55% of base Attack as physical damage (2 per room). | +8 attack or +17.5% of base attack, whichever is greater in magnitude. When a basic attack kills an enemy, strike another enemy for 68.75% of base Attack as physical damage (2 per room). | Hồ sơ đã triển khai |
| Padded Bracer | `padded-bracer` | +5 defense or +12% of base defense, whichever is greater in magnitude. Reduce a direct hit by 30% if it would cost at least 15% of your base max HP before shields (2 per room). | +6 defense or +15% of base defense, whichever is greater in magnitude. Reduce a direct hit by 34.88% if it would cost at least 15% of your base max HP before shields (2 per room). | Hồ sơ đã triển khai |
| Soot-Stained Lens | `soot-stained-lens` | +6 magic power or +14% of base magic power, whichever is greater in magnitude. While free of harmful statuses, paid magic attacks deal 25% more direct damage (2-turn cooldown). | +8 magic power or +17.5% of base magic power, whichever is greater in magnitude. While free of harmful statuses, paid magic attacks deal 31.25% more direct damage (2-turn cooldown). | Hồ sơ đã triển khai |
| Copper Prayer Bead | `copper-prayer-bead` | At the start of your turn, lose 12 Fear if the party has at least 60 Faith (3-turn cooldown). | At the start of your turn, lose 15 Fear if the party has at least 60 Faith (3-turn cooldown). | Hồ sơ đã triển khai |
| Split Hourglass | `split-hourglass` | +4 attack or +10% of base attack, whichever is greater in magnitude. When a direct hit damages an enemy that already began its turn, apply Caught by Sand. Lowers Speed until the next round ends. Also lower Attack by 10% with Enfeebled for 2 turns (4-turn cooldown). | +5 attack or +12.5% of base attack, whichever is greater in magnitude. When a direct hit damages an enemy that already began its turn, apply Caught by Sand. Lowers Speed until the next round ends. Also lower Attack by 12% with Enfeebled for 2 turns (4-turn cooldown). | Hồ sơ đã triển khai |
| Linen Wrist Wrap | `linen-wrist-wrap` | +20 max HP or +12% of base max HP, whichever is greater in magnitude. When an ordinary skill heals other party members, recover 25% of their actual HP restored, up to 5% of your base max HP (3 per room). | +25 max HP or +15% of base max HP, whichever is greater in magnitude. When an ordinary skill heals other party members, recover 31.25% of their actual HP restored, up to 6.25% of your base max HP (3 per room). | Hồ sơ đã triển khai |
| Iron Heel | `iron-heel` | +6 defense or +14% of base defense, whichever is greater in magnitude. -1 speed. Take 25% less direct damage from an enemy who was faster than you when their attack began (2-turn cooldown). | +8 defense or +17.5% of base defense, whichever is greater in magnitude. -1 speed. Take 33% less direct damage from an enemy who was faster than you when their attack began (2-turn cooldown). | Hồ sơ đã triển khai |
| Ancient Sword | `ancient-sword` | +12 attack or +24% of base attack, whichever is greater in magnitude. Deal 20% more direct damage to one enemy above 75% HP (3-turn cooldown). | +15 attack or +30% of base attack, whichever is greater in magnitude. Deal 25% more direct damage to one enemy above 75% HP (3-turn cooldown). | Hồ sơ đã triển khai |
| Heart of Stone | `heart-of-stone` | +10 defense or +22.5% of base defense, whichever is greater in magnitude. If unshielded when an enemy attack targets you, gain 12% of your base max HP as a shield before damage. the shield lasts 3 turns (3-turn cooldown). At turn start, heal 2% of base max HP while shielded (1-turn cooldown). | +13 defense or +27.5% of base defense, whichever is greater in magnitude. If unshielded when an enemy attack targets you, gain 15% of your base max HP as a shield before damage. the shield lasts 3 turns (3-turn cooldown). At turn start, heal 2.5% of base max HP while shielded (1-turn cooldown). | Hồ sơ đã triển khai |
| Eternal Vial | `eternal-vial` | +55 max HP or +24% of base max HP, whichever is greater in magnitude. After enemy damage leaves you at 35% HP or less, recover 15% of your base max HP (when HP is 35% or lower) (4-turn cooldown). | +69 max HP or +30% of base max HP, whichever is greater in magnitude. After enemy damage leaves you at 35% HP or less, recover 18.75% of your base max HP (when HP is 35% or lower) (4-turn cooldown). | Hồ sơ đã triển khai |
| Arcane Core | `arcane-core` | +25 max MP or +24% of base max MP, whichever is greater in magnitude. When your attack or skill personally kills an enemy, recover 10% of your base max MP (3-turn cooldown). | +33 max MP or +30% of base max MP, whichever is greater in magnitude. When your attack or skill personally kills an enemy, recover 13% of your base max MP (3-turn cooldown). | Hồ sơ đã triển khai |
| Thorned Armor | `thorned-armor` | +8 defense or +16% of base defense, whichever is greater in magnitude. After an enemy attack takes your HP, strike the attacker for 45% of base Attack as physical damage (3 per room). | +10 defense or +20% of base defense, whichever is greater in magnitude. After an enemy attack takes your HP, strike the attacker for 56.25% of base Attack as physical damage (3 per room). | Hồ sơ đã triển khai |
| Venomous Dagger (Relic) | `venomous-dagger-relic` | After a direct attack costs an enemy HP, apply Magic Poison to the first survivor for 2 ticks (2-turn cooldown). | After a direct attack costs an enemy HP, apply Magic Poison II to the first survivor for 3 ticks (2-turn cooldown). | Hồ sơ đã triển khai |
| Vampiric Fang | `vampiric-fang` | After a direct attack, recover 18% of the HP it took from enemies, up to 10% of your base max HP (3 per room). | After a direct attack, recover 22.5% of the HP it took from enemies, up to 12.5% of your base max HP (3 per room). | Hồ sơ đã triển khai |
| Quickcharge Rune | `quickcharge-rune` | When a paid skill applies a harmful status, reset that skill’s cooldown so it is ready (available from owner turn 3) (4-turn cooldown). | When a paid skill applies a harmful status, reset that skill’s cooldown so it is ready (available from owner turn 2) (4-turn cooldown). | Hồ sơ đã triển khai |
| Worn Wedding Band | `worn-wedding-band` | +15 max MP or +20% of base max MP, whichever is greater in magnitude. After enemy damage leaves another party member at 35% HP or less, shield the lowest-HP qualifying ally for 15% of their base max HP. the shield lasts 2 turns (3-turn cooldown). | +18 max MP or +24% of base max MP, whichever is greater in magnitude. After enemy damage leaves another party member at 35% HP or less, shield the lowest-HP qualifying ally for 18.75% of their base max HP. the shield lasts 2 turns (3-turn cooldown). | Hồ sơ đã triển khai |
| Child's Whittled Horse | `childs-whittled-horse` | +8 defense or +15% of base defense, whichever is greater in magnitude. After you lose an action to Fear, lose 18 Fear and gain 8% of base max HP as a shield (2 per room). | +10 defense or +18.75% of base defense, whichever is greater in magnitude. After you lose an action to Fear, lose 22.5 Fear and gain 10% of base max HP as a shield (2 per room). | Hồ sơ đã triển khai |
| Half a Chalice | `half-a-chalice` | After effectively healing an ally with an ordinary skill, heal the lowest-HP eligible ally for 35% of the normal effective healing. Team heals use the average across all living targets (3 per room). | After effectively healing an ally with an ordinary skill, heal the lowest-HP eligible ally for 43.75% of the normal effective healing. Team heals use the average across all living targets (3 per room). | Hồ sơ đã triển khai |
| Resonant Tuning Fork | `resonant-tuning-fork` | When a paid skill deals magic damage to at least two enemies, mark the survivors. Their next HP-damaging direct magic attack gains 25% damage. Marks expire after 2 of your turns (2-turn cooldown). | When a paid skill deals magic damage to at least two enemies, mark the survivors. Their next HP-damaging direct magic attack gains 31.25% damage. Marks expire after 2 of your turns (2-turn cooldown). | Hồ sơ đã triển khai |
| Hunter's Tally Stick | `hunters-tally-stick` | +10 attack or +18% of base attack, whichever is greater in magnitude. Bypass 30% of one enemy’s Defense at 35% HP or less (3 per room). | +12 attack or +22.5% of base attack, whichever is greater in magnitude. Bypass 35% of one enemy’s Defense at 35% HP or less (3 per room). | Hồ sơ đã triển khai |
| Executioner's Whetstone | `executioners-whetstone` | +12 attack or +22% of base attack, whichever is greater in magnitude. When a skill kills, its next use gains 30% output for 3 turns; another kill by that skill adds half again up to 45%. A basic attack does not consume the buff (2-turn cooldown). | +15 attack or +27.5% of base attack, whichever is greater in magnitude. When a skill kills, its next use gains 36% output for 3 turns; another kill by that skill adds half again up to 54%. A basic attack does not consume the buff (2-turn cooldown). | Hồ sơ đã triển khai |
| Hollow Reed | `hollow-reed` | +20 max MP or +20% of base max MP, whichever is greater in magnitude. After surviving an enemy attack that costs HP, recover 6% of your base max MP if you are still Calm (2-turn cooldown). | +25 max MP or +25% of base max MP, whichever is greater in magnitude. After surviving an enemy attack that costs HP, recover 7.5% of your base max MP if you are still Calm (2-turn cooldown). | Hồ sơ đã triển khai |
| Ashbound Brooch | `ashbound-brooch` | +8 defense or +16% of base defense, whichever is greater in magnitude. While afflicted, strike an enemy who takes your HP for 35% of your higher base offense as fire damage (3 per room). | +10 defense or +20% of base defense, whichever is greater in magnitude. While afflicted, strike an enemy who takes your HP for 43.75% of your higher base offense as fire damage (3 per room). | Hồ sơ đã triển khai |
| Mourner's Bell | `mourners-bell` | After directly killing an enemy, reduce each other living party member’s Fear by 10 (2 per room). | After directly killing an enemy, reduce each other living party member’s Fear by 12.5 (2 per room). | Hồ sơ đã triển khai |
| Tethered Needle | `tethered-needle` | Shield the first other party member your skill heals for 35% of their actual HP restored (2-turn cooldown). | Shield the first other party member your skill heals for 43.75% of their actual HP restored (2-turn cooldown). | Hồ sơ đã triển khai |
| Ember Wick | `ember-wick` | Enemy-targeting skills spend 1 Faith once to apply Holy Burn for 2 turns (100% single-target, 80% per AoE target); already marked enemies cost nothing, and no cost is paid if all targets are marked. A marked enemy’s death refunds 2 Faith; your direct damage against it rises by 20% (2-turn cooldown). | Enemy-targeting skills spend 1 Faith once to apply Holy Burn for 2 turns (100% single-target, 80% per AoE target); already marked enemies cost nothing, and no cost is paid if all targets are marked. A marked enemy’s death refunds 2 Faith; your direct damage against it rises by 30% (2-turn cooldown). | Hồ sơ đã triển khai |
| Scholar's Insight | `scholars-insight` | When you use a single-ally skill on another ally, restore 6% of their base max MP (2-turn cooldown). | When you use a single-ally skill on another ally, restore 8% of their base max MP (2-turn cooldown). | Hồ sơ đã triển khai |
| Vigil Cloth | `vigil-cloth` | +35 max HP or +16% of base max HP, whichever is greater in magnitude. After an enemy hit, restore one partially damaged HP shield to its original amount and duration (3-turn cooldown). | +44 max HP or +20% of base max HP, whichever is greater in magnitude. After an enemy hit, restore one partially damaged HP shield to its original amount and duration (3-turn cooldown). | Hồ sơ đã triển khai |
| Guardian's Unburnt Ember | `guardians-unburnt-ember` | +10 defense or +20% of base defense, whichever is greater in magnitude. Intercept a single-target enemy attack against an ally below 50% HP. If you survive, recover 1% of base max HP plus 50% of HP lost, and lose 5 Fear (3 per room, once per round). | +13 defense or +25% of base defense, whichever is greater in magnitude. Intercept a single-target enemy attack against an ally below 50% HP. If you survive, recover 2.8% of base max HP plus 50% of HP lost, and lose 5 Fear (3 per room, once per round). | Hồ sơ đã triển khai |
| Runner's Ankle Cord | `runners-ankle-cord` | +2 speed. After directly killing a slower enemy, gain 20% of base Attack and 1 Speed for this fight. Stacks twice (2-turn cooldown). | +2 speed. After directly killing a slower enemy, gain 29% of base Attack and 1 Speed for this fight. Stacks twice (2-turn cooldown). | Hồ sơ đã triển khai |
| Spiked Cloak | `spiked-cloak` | +12 defense or +24% of base defense, whichever is greater in magnitude. After an enemy attack takes your HP, strike the attacker for 50% of base Attack as physical damage. Also apply Bleeding for 2 turns (2-turn cooldown). | +15 defense or +30% of base defense, whichever is greater in magnitude. After an enemy attack takes your HP, strike the attacker for 60% of base Attack as physical damage. Also apply Bleeding for 2 turns (2-turn cooldown). | Hồ sơ đã triển khai |
| Serpent Ring | `serpent-ring` | Deal 20% more direct damage to a Poisoned enemy (3-turn cooldown). At turn start, apply Poisoned II to one random enemy for 2 ticks (no cooldown). | Deal 30% more direct damage to a Poisoned enemy (3-turn cooldown). At turn start, apply Poisoned II to one random enemy for 2 ticks (no cooldown). | Hồ sơ đã triển khai |
| Thunder Totem | `thunder-totem` | +12 magic power or +20% of base magic power, whichever is greater in magnitude. At the start of your turn, strike a random reachable enemy for 60% of current Magic Power as lightning damage. The target has 10% chance to receive Stunned (2-turn cooldown). | +15 magic power or +25% of base magic power, whichever is greater in magnitude. At the start of your turn, strike a random reachable enemy for 75% of current Magic Power as lightning damage. The target has 12% chance to receive Stunned (2-turn cooldown). | Hồ sơ đã triển khai |
| Armor of Wholeness | `armor-of-wholeness` | +8 attack or +12% of base attack, whichever is greater in magnitude. +8 defense or +14% of base defense, whichever is greater in magnitude. +40 max HP or +16% of base max HP, whichever is greater in magnitude. Reduce the first 2 direct enemy hits by 25% during the next 1 turn (3-turn cooldown). | +10 attack or +15% of base attack, whichever is greater in magnitude. +10 defense or +17.5% of base defense, whichever is greater in magnitude. +50 max HP or +20% of base max HP, whichever is greater in magnitude. Reduce the first 2 direct enemy hits by 30% during the next 1 turn (3-turn cooldown). | Hồ sơ đã triển khai |
| Phantom Step | `phantom-step` | Evade an eligible enemy hit, then mark the attacker with Marked for 2 turns; your next-turn strike against it gains 60% of your higher base offense (3-turn cooldown). | Evade an eligible enemy hit, then mark the attacker with Marked for 2 turns; your next-turn strike against it gains 90% of your higher base offense (3-turn cooldown). | Hồ sơ đã triển khai |
| Bundle of Undelivered Letters | `bundle-of-undelivered-letters` | When you buff an ally, reduce their Fear gain by 30% for 1 turn, up to 60% (no cooldown). Reduce Faith lost by the party by 20%; duplicate copies do not stack. | When you buff an ally, reduce their Fear gain by 35% for 1 turn, up to 70% (no cooldown). Reduce Faith lost by the party by 20%; duplicate copies do not stack. | Hồ sơ đã triển khai |
| Guardian's Scale | `guardians-scale` | +14 defense or +26% of base defense, whichever is greater in magnitude. After an enemy attack takes your HP, gain 35% of base Defense until the end of your next turn (2-turn cooldown). | +18 defense or +32.5% of base defense, whichever is greater in magnitude. After an enemy attack takes your HP, gain 43.75% of base Defense until the end of your next turn (2-turn cooldown). | Hồ sơ đã triển khai |
| Cracked Spiral Stone | `cracked-spiral-stone` | +30 max MP or +26% of base max MP, whichever is greater in magnitude. At 70% MP or more, paid skills cost 35% less MP (3 per room). | +38 max MP or +32.5% of base max MP, whichever is greater in magnitude. At 70% MP or more, paid skills cost 41.5% less MP (3 per room). | Hồ sơ đã triển khai |
| Torn Lock-Plate | `torn-lock-plate` | +10 defense or +18% of base defense, whichever is greater in magnitude. After incoming damage, gain a shield equal to 1% of current max HP. When it breaks, create another; each break raises its capacity by 20%, up to 50% of base max HP (no cooldown). | +13 defense or +22.5% of base defense, whichever is greater in magnitude. After incoming damage, gain a shield equal to 1% of current max HP. When it breaks, create another; each break raises its capacity by 22.5%, up to 60% of base max HP (no cooldown). | Hồ sơ đã triển khai |
| Censer of Ash | `censer-of-ash` | +16 magic power or +28% of base magic power, whichever is greater in magnitude. Paid magic attacks gain 15% direct damage per harmful status family on the target, up to 45% (3 per room). | +20 magic power or +35% of base magic power, whichever is greater in magnitude. Paid magic attacks gain 18.75% direct damage per harmful status family on the target, up to 56.25% (3 per room). | Hồ sơ đã triển khai |
| Signal Whistle | `signal-whistle` | +3 speed. When your skill lowers an ally’s Fear and they have a damaging action queued, grant one such ally 30% more damage on their next direct hit. Expires after 2 turns (3-turn cooldown). | +3 speed. When your skill lowers an ally’s Fear and they have a damaging action queued, grant one such ally 28% more damage on their next direct hit. Expires after 2 turns (2-turn cooldown). | Hồ sơ đã triển khai |
| Ossuary Lantern | `ossuary-lantern` | +14 magic power or +24% of base magic power, whichever is greater in magnitude. When an enemy dies while suffering any damage-over-time status except Hexed, strike another for 60% of base Magic Power as magic damage (2 per room). | +18 magic power or +30% of base magic power, whichever is greater in magnitude. When an enemy dies while suffering any damage-over-time status except Hexed, strike another for 75% of base Magic Power as magic damage (2 per room). | Hồ sơ đã triển khai |
| Red Glass Ampoule | `red-glass-ampoule` | Spend 1 Bleeding stack for 40% more direct damage only if it lets the same hit finish the current HP bar (4-turn cooldown). | Spend 2 Bleeding stacks for 55% more direct damage only if it lets the same hit finish the current HP bar (4-turn cooldown). | Hồ sơ đã triển khai |
| Hourkeeper's Eye | `hourkeepers-eye` | +8 attack or +14% of base attack, whichever is greater in magnitude. When a direct hit damages an enemy that already began its turn, apply Hourkeeper’s Opening. The target takes 25% more direct damage from party attacks until the next round ends (2-turn cooldown). | +10 attack or +17.5% of base attack, whichever is greater in magnitude. When a direct hit damages an enemy that already began its turn, apply Hourkeeper’s Opening. The target takes 31.25% more direct damage from party attacks until the next round ends (2-turn cooldown). | Hồ sơ đã triển khai |
| Surgeon's Ledger | `surgeons-ledger` | One afflicted recipient of your healing skill recovers 40% more HP, then loses their oldest harmful status (3-turn cooldown). | One afflicted recipient of your healing skill recovers 68% more HP, then loses their oldest harmful status (3-turn cooldown). | Hồ sơ đã triển khai |
| Sealed Retort | `sealed-retort` | +18 max MP or +14% of base max MP, whichever is greater in magnitude. +12 magic power or +22% of base magic power, whichever is greater in magnitude. A paid skill that inflicts Poisoned refunds 50% of its actual MP cost, up to 8% of base max MP (3 per room). | +22 max MP or +17.5% of base max MP, whichever is greater in magnitude. +15 magic power or +27.5% of base magic power, whichever is greater in magnitude. A paid skill that inflicts Poisoned refunds 62.5% of its actual MP cost, up to 10% of base max MP (3 per room). | Hồ sơ đã triển khai |
| Sleepless Watch | `sleepless-watch` | When Fear would cost you an action, keep it. Fear cannot increase for 1 turn from this trigger; Fear can still decrease (3-turn cooldown). | When Fear would cost you an action, keep it. Fear cannot increase for 2 turns from this trigger; Fear can still decrease (3-turn cooldown). | Hồ sơ đã triển khai |
| Fused Twin Coins | `fused-twin-coins` | +12 attack or +18% of base attack, whichever is greater in magnitude. +10 defense or +18% of base defense, whichever is greater in magnitude. At room start, link one random other living character. Transfer 50% of a linked ally’s incoming direct damage to you before Defense, once per round; you take it through your own Defense. Death ends the link for that room; damage over time is excluded (no cooldown). | +15 attack or +22.5% of base attack, whichever is greater in magnitude. +12 defense or +22.5% of base defense, whichever is greater in magnitude. At room start, link one random other living character. Transfer 50% of a linked ally’s incoming direct damage to you before Defense, once per round; you take it through your own Defense. Death ends the link for that room; damage over time is excluded (no cooldown). | Hồ sơ đã triển khai |
| Covenant of Ashes | `covenant-of-ashes` | +18 magic power or +26% of base magic power, whichever is greater in magnitude. Below 40 Faith, paid skills deal 35% more direct damage and heal 35% more (3 per room). | +22 magic power or +32.5% of base magic power, whichever is greater in magnitude. Below 40 Faith, paid skills deal 40% more direct damage and heal 43.75% more (3 per room). | Hồ sơ đã triển khai |
| Crown of Destruction | `crown-of-destruction` | +18 attack or +24% of base attack, whichever is greater in magnitude. After an ultimate, strike all reachable enemies for 70% of your higher base offense as fire damage (4-turn cooldown). | +22 attack or +30% of base attack, whichever is greater in magnitude. After an ultimate, strike all reachable enemies for 87.5% of your higher base offense as fire damage (4-turn cooldown). | Hồ sơ đã triển khai |
| Immortal Heart | `immortal-heart` | +12 defense or +18% of base defense, whichever is greater in magnitude. +80 max HP or +30% of base max HP, whichever is greater in magnitude. When HP crosses below 40%, gain a shield equal to 25% of base max HP for 3 turns (when HP is 40% or lower) (4-turn cooldown). While shielded, take 25% less direct damage (no cooldown). | +15 defense or +22.5% of base defense, whichever is greater in magnitude. +100 max HP or +37.5% of base max HP, whichever is greater in magnitude. When HP crosses below 40%, gain a shield equal to 30% of base max HP for 3 turns (when HP is 40% or lower) (4-turn cooldown). While shielded, take 29.41% less direct damage (no cooldown). | Hồ sơ đã triển khai |
| Reaper's Covenant | `reapers-covenant` | +14 attack or +22% of base attack, whichever is greater in magnitude. After directly killing an enemy, recover 12% of base max HP and gain unused healing as a shield up to 10% of base max HP. Excess healing is banked for this room and can strengthen a later kill shield; the bank clears when the room ends (3 per room). | +18 attack or +27.5% of base attack, whichever is greater in magnitude. After directly killing an enemy, recover 15% of base max HP and gain unused healing as a shield up to 12.5% of base max HP. Excess healing is banked for this room and can strengthen a later kill shield; the bank clears when the room ends (3 per room). | Hồ sơ đã triển khai |
| Eternal Scholar's Tome | `eternal-scholars-tome` | +25 max MP or +20% of base max MP, whichever is greater in magnitude. +16 magic power or +24% of base magic power, whichever is greater in magnitude. Your skill hits against enemies have 80% chance to seal each target’s skills for 1 turn (not bosses); each success restores 2% of each ally’s base max MP and 3% of yours (3-turn cooldown). | +31 max MP or +25% of base max MP, whichever is greater in magnitude. +20 magic power or +30% of base magic power, whichever is greater in magnitude. Your skill hits against enemies have 80% chance to seal each target’s skills for 1 turn (not bosses); each success restores 2.5% of each ally’s base max MP and 3.75% of yours (3-turn cooldown). | Hồ sơ đã triển khai |
| Snapped Ritual Blade | `snapped-ritual-blade` | +18 attack or +30% of base attack, whichever is greater in magnitude. Mark one random enemy with Marked; choose another when it dies (no cooldown). Deal 40% more direct damage to the enemy marked with Marked; half bonus against bosses and elites (2-turn cooldown). | +23 attack or +37.5% of base attack, whichever is greater in magnitude. Mark one random enemy with Marked; choose another when it dies (no cooldown). Deal 50% more direct damage to the enemy marked with Marked; half bonus against bosses and elites (2-turn cooldown). | Hồ sơ đã triển khai |
| Stormglass Orb | `stormglass-orb` | +20 magic power or +30% of base magic power, whichever is greater in magnitude. After a paid magic attack, strike the first damaged enemy still alive for 70% of base Magic Power as lightning damage (2-turn cooldown). | +25 magic power or +37.5% of base magic power, whichever is greater in magnitude. After a paid magic attack, strike the first damaged enemy still alive for 87.5% of base Magic Power as lightning damage (2-turn cooldown). | Hồ sơ đã triển khai |
| Unbroken Seal | `unbroken-seal` | +14 defense or +24% of base defense, whichever is greater in magnitude. +40 max HP or +16% of base max HP, whichever is greater in magnitude. When your Fear rises to 70 or higher, lose 25 Fear and cancel the next harmful enemy status before the end of your next turn (4-turn cooldown). | +18 defense or +30% of base defense, whichever is greater in magnitude. +50 max HP or +20% of base max HP, whichever is greater in magnitude. When your Fear rises to 70 or higher, lose 31.2 Fear and cancel the next harmful enemy status before the end of your next turn (4-turn cooldown). | Hồ sơ đã triển khai |
| Loom of Last Breaths | `loom-of-last-breaths` | +45 max HP or +16% of base max HP, whichever is greater in magnitude. +18 magic power or +26% of base magic power, whichever is greater in magnitude. When a skill heals a recipient who began the heal at 35% HP or less, heal the most injured qualifying recipient for 12% of base max HP and shield them for 10% (3-turn cooldown). | +56 max HP or +20% of base max HP, whichever is greater in magnitude. +22 magic power or +32.5% of base magic power, whichever is greater in magnitude. When a skill heals a recipient who began the heal at 35% HP or less, heal the most injured qualifying recipient for 15% of base max HP and shield them for 12.5% (3-turn cooldown). | Hồ sơ đã triển khai |
| Heart of the Furnace | `heart-of-the-furnace` | +18 attack or +28% of base attack, whichever is greater in magnitude. +10 defense or +16% of base defense, whichever is greater in magnitude. Store HP lost to direct attacks as Heat. At 15% of base max HP, spend it to strike all reachable enemies for 65% of base Attack as fire damage. Each hit has 80% chance to apply Burning (3 per room). | +22 attack or +35% of base attack, whichever is greater in magnitude. +12 defense or +20% of base defense, whichever is greater in magnitude. Store HP lost to direct attacks as Heat. At 15% of base max HP, spend it to strike all reachable enemies for 81.25% of base Attack as fire damage. Each hit has 80% chance to apply Burning (3 per room). | Hồ sơ đã triển khai |
| Vessel of the Black Tide | `vessel-of-the-black-tide` | +20 magic power or +28% of base magic power, whichever is greater in magnitude. While equipped, keep yourself Poisoned I and restore it at turn start if cleansed. At turn start while Poisoned, strike for 70% of base Magic Power and apply matching Poison rank (Poisoned / Poisoned II / Poisoned III) for 2 ticks (3-turn cooldown). | +25 magic power or +35% of base magic power, whichever is greater in magnitude. While equipped, keep yourself Poisoned I and restore it at turn start if cleansed. At turn start while Poisoned, strike for 100% of base Magic Power and apply matching Poison rank (Poisoned / Poisoned II / Poisoned III) for 2 ticks (3-turn cooldown). | Hồ sơ đã triển khai |
| Crown of the Unburied | `crown-of-the-unburied` | +25 max MP or +20% of base max MP, whichever is greater in magnitude. +18 magic power or +26% of base magic power, whichever is greater in magnitude. When a summon dies to an enemy or uses its last action, strike a reachable enemy for 90% of your higher base offense as magic damage and gain a shield for 12% of base max HP (3-turn cooldown). | +31 max MP or +25% of base max MP, whichever is greater in magnitude. +22 magic power or +32.5% of base magic power, whichever is greater in magnitude. When a summon dies to an enemy or uses its last action, strike a reachable enemy for 112.5% of your higher base offense as magic damage and gain a shield for 15% of base max HP (3-turn cooldown). | Hồ sơ đã triển khai |
## Định danh bản sao, trùng hiệu ứng và dữ liệu

Game hiện lưu equippedArtifactIds theo danh tính nội dung; hai bản sao có thể cùng danh tính. Bậc thường trực và nguy cơ phá hủy cần **ID bản sao** ổn định. Không lưu bậc lên định nghĩa danh mục dùng chung hoặc phá mọi ID trùng. Thêm registry bản sao trong run với baseArtifactId và forgeGrade0/1; dùng tham chiếu bản sao cho sở hữu, trang bị, thưởng, trao đổi/hiến tế và mục tiêu lò. ID gốc vẫn điều khiển lore, nguồn rơi và kiểm tra kết thúc. Bậc không đổi danh tính lời nguyền hoặc tạo mục danh mục mới, nên vẫn101 món.

Chuyển mỗi lần xuất hiện trang bị cũ và phần thưởng Artifact thực đang chờ (kể cả jackpot thứ hai trong hàng đợi) thành bản sao bậc0 riêng, định danh xác định, không đổi thứ tự, chủ sở hữu hoặc trạng thái ép trang bị. Biên nhận hiển thị thưởng như lastRoomDrops phải tham chiếu bản sao đã tạo hoặc giữ ID gốc chỉ để trình bày; không tạo thêm item từ một lần xuất hiện trên màn hình. Danh sách mời mua merchant/event là lời chào hàng, không phải đồ sở hữu; chỉ tạo bản sao khi thực sự cấp/mua. Hồ sơ nâng đã duyệt theo dữ liệu chọn mọi trường của bậc trong phân bổ giá trị toàn món; engine/UI không rẽ nhánh theo ID nội dung Artifact. Lưu giai đoạn tiếp nối sau boss (thưởng/chọn, nhật ký/điềm báo/memory, camp, lò, chuyển tầng, hoàn tất) cùng dịch vụ và kiểm tra trước nhánh UI tải lại hiện tự khởi động cờ camp/chuyển tầng không lưu từ mọi phòng boss đã hoàn tất. Tải lò đang mở/đã dùng/bỏ qua phải tiếp tục giai đoạn đã lưu, không bỏ qua rèn hoặc mở lại dịch vụ xong. Lưu trạng thái lò theo run/phiên bản tầng/phiên bản thắng boss: ID phòng tạo ra, trạng thái mở/đã dùng/bỏ qua, ID lần thử, bản sao mục tiêu, loại trả/phí đã khóa hoặc biên nhận nguyên liệu đã tiêu, kết quả đã chốt và đã xem kết quả.

Bản sao cùng danh tính gốc giữ toàn bộ quy tắc không cộng dồn, chọn nguồn và dùng chung số lần phòng/CD hiện tại. Trong một người mang, dùng bậc cao nhất đang trang bị cho quy tắc kích hoạt duy nhất của danh tính đó; không chạy cả bản gốc và tôi luyện. Chỉ số thường trực vẫn cộng theo từng bản sao thực trong trần cơ bản. Giữa người mang, giữ thứ tự nhận thay/nguồn/đội bình thường; nâng không reset hạn mức hoặc giành ưu tiên trước người khác. Trao đổi/hiến tế/giá merchant vẫn theo độ hiếm gốc trừ khi thiết kế kinh tế riêng đổi; không tự thêm giá bán hoặc chuyển bậc sang item mới roll.

## Giao dịch nguyên tử và lưu trữ

Chỉ xác nhận sau khi kiểm tra lại bản sao thực đang trang bị trên người còn sống, bậc0, hợp lệ và lò hiện tại chưa dùng. Giải quyết chọn thưởng đang chờ trước khi chọn mục tiêu; game hiện không có túi Artifact chưa gán tồn tại lâu dài, nên không bịa mục tiêu trong ba lô. Chọn trên ba ô sẵn có của bất kỳ thành viên còn sống nào. Mục bị khóa hiện lý do riêng; đồ trên nhân vật chết không hợp lệ. Kiểm tra lại cách trả: coin đội đủ phí tier mục tiêu, hoặc bản sao nguyên liệu khác cùng tier có thể tháo/không Cursed/không cần truyện đang thực sự thuộc thành viên còn sống. Nếu sở hữu/trạng thái hoặc tài nguyên trả đổi trước chốt, từ chối mà không roll, trừ tài nguyên hoặc tiêu cơ hội.

Chốt ID bản sao mục tiêu, cách trả/phí đã khóa, trừ coin HOẶC xóa đúng nguyên liệu, tiêu cơ hội lò, một roll kết quả và biến đổi mục tiêu thành một giao dịch đã lưu TRƯỚC hoạt ảnh/kết quả. Tạo trạng thái sở hữu cuối trước khi tính lại mỗi người bị tác động một lần; nếu nguyên liệu và mục tiêu cùng người mang, không lộ trạng thái chỉ số trung gian. Nếu cùng ID gốc, luôn dùng ID bản sao riêng, không dùng indexOf(ID gốc). Dùng luồng RNG Forge độc lập với chiến đấu, rơi đồ và bố cục tầng. Kết quả duy nhất của lò gắn với định danh run/mốc/lần thử đã lưu thay vì mục tiêu được chọn, nên đổi mục tiêu từ cùng bản lưu trước thử không tìm được kết quả thuận lợi riêng cho một món. Tải save tiếp tục kết quả đã chốt, không roll mới. Vào lại, thanh HP boss thứ hai, mở lại UI hoặc callback thắng lặp không tạo cơ hội khác. Phát lại giao dịch đã chốt nhưng chưa trình bày hết đúng một lần, không nhân nâng/xóa.

Nếu lưu bền vững thất bại, không công bố biên nhận thành công/thất bại và không cho lần thử mới từ trạng thái chỉ đổi một phần; khôi phục hoặc giữ giao dịch có thể thử lưu lại với cùng kết quả đã khóa đến khi lưu thành công.

Save cũ: thắng mốc đã chốt trước chuyển dữ liệu không nhận lò hồi tố. Đánh dấu nguồn đã hoàn tất là legacy-settled; không tạo lò qua nhánh UI tải lại. Trận boss chưa giải quyết khi chuyển dữ liệu tạo cơ hội bình thường nếu thắng thực về sau. Trạng thái lò đã lưu kiểu mới luôn tiếp tục chính xác.

Cách này bảo vệ luồng lưu/tải thông thường; không hứa chống sửa file hoặc khôi phục mọi backup ngoài game. Không thêm dịch vụ tài khoản hoặc chống gian lận cho thiết kế chơi đơn.

Sau khi tiêu nguyên liệu trả, thành công chỉ đổi bậc mục tiêu và giữ ô của nó. Thất bại thường giữ nguyên bản sao/bậc mục tiêu nhưng không khôi phục nguyên liệu trả. Tính lại/giới hạn mỗi người bị mất nguyên liệu hoặc đổi kết quả mục tiêu đúng một lần từ trạng thái cuối. Phá hủy chỉ xóa tham chiếu đang trang bị/bản sao registry được chọn, dọn đóng góp riêng, tính lại/giới hạn chỉ số và để trống ô. Bản sao khác ngoài nguyên liệu đã chọn rõ, Ability, buff không liên quan các món bị xóa và cờ danh tính truyện không bị tác động. Rèn không phát sự kiện chết vì HP âm, kích hoạt hồi bằng skill, coin phế liệu, thưởng/bộ đếm hiến tế nghi lễ hoặc proc Artifact đệ quy.

## Trình bày cho người chơi

Dùng màn hình phòng an toàn riêng, không phải lệnh chiến đấu. Hiện người mang hiện tại, độ hiếm gốc, bản sao+bậc và khác biệt chỉ số VÀ quy tắc trước/sau chính xác cùng khoảng giá trị toàn món dự định. Món nhiều chỉ số/kết hợp phải cho thấy mọi phần đổi và mọi phần cố định đã tính trong phân bổ; không trình bày một trục được tăng như toàn bộ giá trị. Món không chỉ số không được hiển thị tăng chỉ số bịa. Hiện lựa chọn cách trả và phí trước ba xác suất loại trừ nhau: **Nâng50% / Mục tiêu nguyên vẹn45% / Mục tiêu bị phá5%**. Hiện coin đội trước/sau hoặc đúng tên/bậc/người mang/ô của nguyên liệu. Xem trước gộp gồm cả chỉ số mất vì nguyên liệu và thay đổi mục tiêu trên mọi người bị tác động, không chỉ phần tăng của mục tiêu.

Xác nhận phải nêu mục tiêu/người mang, chi phí được chọn và đúng nguyên liệu/người mang nếu dùng. Ghi rõ thất bại thường vẫn mất chi phí và5% phá hủy có thể xóa cả nguyên liệu lẫn mục tiêu khi trả Artifact; vẫn hủy được trước chốt. Sau chốt hiện kết quả đã lưu và cơ hội đã tiêu. Bản Cursed/cốt truyện/đặc biệt và đã+1 vẫn hiện kèm lý do rõ. Được rời đi không thử, kể cả khi mọi món đều bị khóa; đóng phòng đánh dấu bỏ qua, vào lại không đảo ngược được. Không ghi lỗi thiếu tiền chung cho một mục không hợp lệ.

Hướng chữ trong game bằng tiếng Anh: tên phòng **The Ashen Forge**; hậu tố bậc **+1**; nhãn kết quả **Tempered**, **Unchanged**, **Destroyed**. Flavor giữ u ám, ngắn. Phím/footer/câu hiển thị chính xác cần review khi triển khai UI theo ngữ pháp gợi ý phím hiện có.

## Kiểm chứng và yêu cầu cân bằng

| Kiểm tra | Kết quả cần có |
|---|---|
|Mốc|Boss hoàn tầng thực ở tầng5/10/15 tạo một lò; Elite/boss event, thua, chạy, chuyển phase và thắng lặp không tạo|
|Luồng|Loot/chọn thưởng boss và điềm báo/nhật ký xử lý một lần; lò trước chuyển tầng; giữ checkpoint100 và luồng tiếp tục Founder120 đã khai báo|
|Đồ thị|Không vào trước thắng boss; một phòng dịch vụ ngoài đồ thị thường; không đổi số đường/kiểm tra nút cuối; nguồn phòng thực thắng gồm boss chèn ở phòng vào; lưu đúng dịch vụ/bản đồ/cửa ra|
|Xác suất|Biên roll0/49/50/94/95/99 đúng;50+45+5=100; một roll, không phá hủy có điều kiện|
|Hợp lệ|Đúng30 khóa/71 nâng cho bản nháp; cả8 Cursed và Waystone từ chối dù hồ sơ sai; khóa truyện tương lai ưu tiên hơn chỉ tiêu phần trăm|
|Hồ sơ|Đúng71 phạm vi ứng viên và30 danh tính khóa; mỗi danh tính phát hành nâng được cần hồ sơ số đã duyệt với V1/V0 trong1.20–1.30 trên tình huống tham chiếu cùng trọng số được ghi; bậc0 đúng spec mới nhất; tính cả chỉ số/cơ chế/tiện ích cố định; không hồ sơ món khóa|
|Lượt chỉ số|Cả28 danh tính gốc không chỉ số vẫn không chỉ số; bộ hai/ba không bị nhân toàn bộ; không vô tình thêm lại/bỏ chỉ số dương/âm|
|Bản sao|Hai bản cùng ID độc lập; biến đổi mục tiêu chỉ tác động mục tiêu đã chọn, cùng xóa đúng nguyên liệu khi chọn cách đó; giữ ID gốc/độ hiếm; tối đa một bậc|
|Lần thử|Xem/hủy/mục tiêu sai không roll; mọi kết quả tiêu một lần VÀ nguyên liệu trả đã chọn; thất bại còn nguyên chỉ thử ở lò sau; không roll lại khi tải/vào lại|
|Thanh toán|Coin25/35/50/75 theo độ hiếm gốc mục tiêu; đúng đủ tiền hợp lệ; thiếu tiền/đổi nguyên liệu từ chối trước RNG; cùng độ hiếm không phải bậc rèn; UID nguyên liệu khác, cho trùng danh tính; cấm Cursed/cốt truyện/khóa tháo; cho nguyên liệu thường không nâng được; không trả cả hai/hoàn phí; nguyên liệu+1 không thêm giá trị|
|Tài nguyên|Không hồi HP/MP hiện tại từ tăng chỉ số; giới hạn khi xóa; không loot/hao/hồi boon/trừ phước lành thêm; hook Artifact hoàn phòng đúng một lần|
|Ranh giới chiến đấu|Giữ trần/cách ly nguồn/số lần phòng/CD; không proc tại lò; bậc không reset bản ghi phòng đã lưu|
|Baton|Hiệu chỉnh chung MAG+điều phối; totem đúng nửa, tính quy tắc summon thêm; giữCD3/dài1 và không DoT; không coi nền30% cũ đã duyệt|
|Guardian/Runner|Giữ Guardian100%,1/vòng3/phòng và hồi50%HP thực mất; giữ Runner20%ATK+1SPD mỗi stack,max2,CD2|
|Hồi/MP|Chalice trung bình đội không chí mạng; không thưởng hồi dư; mọi hoàn/chuyển<=80%chi phí thực; giảm chi phí chung<=45%|
|Khôi phục|Lỗi giữa chốt/trình bày tiếp tục đúng kết quả, trừ chi phí và biến đổi một lần; chuyển save cũ giữ số danh tính/hành vi truyện, bỏ hồi tố thắng trước và không tạo bản sao từ biên nhận; giai đoạn đã lưu ưu tiên hơn tự chuyển tầng khi tải|
|Cân bằng|Đo trận ngắn/dài và nhiều tầng, lựa chọn nâng, tần suất cách trả, chi phí cơ hội coin/Artifact, tác động phá hủy, bậc thấp+1 so bậc cao gốc và hồ sơ áp đảo vĩnh viễn; hiệu chỉnh toàn món phải tính tương tác chỉ số/cơ chế; bảng phạm vi không phải hồ sơ số đã duyệt hoặc kết quả cân bằng đã đo|

Spec này không đổi code gameplay, JSON phát hành hoặc save. Triển khai làm lại Artifact/định danh bản sao trước hoặc cùng Forge; không thể gắn an toàn bằng cách sửa dữ liệu danh mục ID dùng chung.
<!-- docs:intent-end -->

## Đối chiếu năm hồ sơ đầu tiên

<!-- docs:intent-begin -->
Chạy `bun run tools/curve/artifacts.ts` để so bản không mang món, bản gốc và bản +1 trên Knight, Paladin và Viking ở các mức đầu, giữa và cuối. Phép đo gọi trực tiếp phần tính chỉ số và kích hoạt Artifact trong engine. Mỗi đóng góp được kiểm tra riêng. Các tình huống tham chiếu gồm cuối vòng khi Fear cao, cuối lượt khi còn nửa HP, nhận sát thương khi còn tối đa 40% HP và bị địch nhắm đánh khi chưa có lá chắn. Số lần dùng, CD và điều kiện giữ nguyên.

- **Pendant of Calm**. HP S(18,10) thành S(22,12.5), mỗi lần đủ điều kiện giảm sáu Fear thay cho năm.
- **Stone of Endurance**. HP S(25,14) thành S(31,17.5), hồi 10% HP tối đa cơ bản thay cho 8%.
- **Charm of Life**. HP S(35,22) thành S(44,27.5), lá chắn khẩn cấp tăng từ 15% lên 18.75% HP tối đa cơ bản.
- **Heart of Stone**. DEF D(10,22) thành D(13,27.5), lá chắn trước khi nhận sát thương tăng từ 12% lên 15% HP tối đa cơ bản.
- **Eternal Vial**. HP S(55,24) thành S(69,30), hồi máu khẩn cấp tăng từ 15% lên 18.75% HP tối đa cơ bản.

## Kiểm tra các hồ sơ bổ sung và trận đấu

Công cụ chạy 26.987 ca so sánh không trang bị, bậc gốc và +1 cho 71 hồ sơ. Các phép đo dùng cấp 1, 10, 20, 35, 60 và 100 với ba lớp tham chiếu cho mỗi nhóm cơ chế. Mẫu tiêu hao MP lấy chi phí thật từ các bậc kỹ năng đã mở khóa. Các mẫu khác thay đổi sát thương, số HP hồi, số nhóm trạng thái có hại hoặc số triệu hồi. Công cụ đo chỉ số trước khi kích hoạt, dùng sát thương thực nhận trong phép đo công kích và dùng phần HP hiệu dụng tăng thêm khi đo giảm sát thương. Cùng một cách tổng hợp được áp dụng ở hai bậc. Mọi trục đã đo đều phải nằm trong khoảng 1,20–1,30.

Chạy `bun run tools/curve/artifacts.ts --encounters` để thử lại 300 trận boss có seed ở tầng 5, 30, 65 và 100. Năm đội hình bắt đầu với 70% HP và 75% MP. Nhóm không có Artifact thắng 50/60. Nhóm phòng thủ thắng 53/60 ở bậc gốc và 54/60 ở +1. Nhóm theo vai trò thắng 53/60 ở cả hai bậc. Không trận nào hết giới hạn lượt. Công cụ ghi riêng số vòng, số nhân vật gục và Fear. Chi phí qua nhiều tầng được đo bằng các lượt chơi đối chiếu riêng.

### Hiệu chỉnh bổ sung

| Hồ sơ | Thay đổi ở +1 | Kết quả tham chiếu |
|---|---|---|
| Snapped Ritual Blade | ATK S(23,37.5) và +50% sát thương trực tiếp khi đủ điều kiện. CD vẫn có sàn 1. | Sát thương tăng thêm đạt 1,273× qua 54 ca kéo dài 3–7 lượt, dùng kỹ năng thật khi sẵn sàng và đánh thường khi chờ CD. |
| Executioner’s Whetstone | ATK S(15,27.5). Giữ nguyên phần giảm CD sau khi kết liễu và CD của món. | Đạt 1,229× qua 54 ca. Riêng các ca việc giảm CD làm đổi sát thương thực tế đạt 1,216×. |
| Hourkeeper’s Eye | ATK S(10,17.5) và Exposure 31,25% sát thương trực tiếp. | Đạt 1,244× trên quái thường và 1,262× trên boss qua 435 ca hai vòng. Exposure giữ giá trị khi tải lại và vẫn chịu trần +100% dùng chung. |
| Sleepless Watch | Giữ một lượt vốn bị mất vì Fear và giảm 24 Fear. | Ở áp lực đều, số lượt kỳ vọng và sát thương trực tiếp đều đạt 1,225×. Ở áp lực cao, số lượt đạt 1,273× và sát thương đạt 1,279×. Riêng mẫu chỉ kéo dài bốn vòng cho mức tăng thấp hơn, lần lượt 1,183× và 1,186×. |

### Sharp Claw +1

Mỗi stack Bleeding do Sharp Claw +1 tạo ra gây thêm 25% sát thương. Món vẫn áp Bleeding hai lượt sau đòn đánh thường đủ điều kiện, tối đa ba lần mỗi phòng. Hệ số được lưu cùng từng stack. Các stack từ kỹ năng hoặc bản Artifact khác giữ hệ số của chúng khi dùng chung trạng thái.

Mẫu thử tăng thời lượng bên dưới ghi lại phương án đã bị loại. Phương án được chọn dùng 762 ca tham chiếu với ba lớp, quái thường và boss, cả trường hợp chỉ có Bleeding từ món lẫn khi có thêm stack của đồng đội. Bốn nhóm tham chiếu đạt 1,238–1,296×. Mẫu trận riêng ở tầng 15, 20, 45, 80 và 100 dùng tám seed và cùng trọng số giữa các bản. Khi tính cả đội hình Ninja dùng kỹ năng, số gộp là 1,241× ở phòng thường và 1,250× ở phòng hộ vệ. Nhóm Ninja phòng thường đạt 1,523× trên mức đóng góp gốc nhỏ, còn nhóm Ninja phòng hộ vệ có đóng góp bằng không ở cả hai bậc.

### Venomous Dagger (Relic) +1

Poison do Venomous Dagger +1 áp gây thêm 20% sát thương. Hệ số đi theo nguồn Poison đang có hiệu lực, kể cả qua lần làm mới cùng bậc. Poison do kỹ năng khác tạo ra giữ hệ số gốc. Hai nhóm tham chiếu có đóng góp dương đạt 1,209× và 1,232× trong 762 ca. Ca có Poison cùng bậc còn mới từ đồng đội có đóng góp bằng không ở cả hai bậc.

Mẫu độc lập gồm 240 ca đối chứng trên Rogue, Ninja và Archer ở tầng 15, 20, 45, 80 và 100. Sát thương Poison biên gộp đạt 1,206× ở phòng thường và 1,249× ở phòng hộ vệ. Sát thương quy riêng cho món đạt tương ứng 1,201× và 1,226×. Các nhóm nhỏ có thể nằm ngoài ngưỡng. Rogue ở phòng hộ vệ không cho mức đóng góp gốc dương để tính tỷ lệ.

### Độ nhạy của các cấu hình thử

| Ứng viên | Thông số đã thử và kết quả |
|---|---|
| Scholar’s Insight | Tăng từ hai lên ba lần mỗi phòng, với 4–6% MP cơ bản của đồng đội mỗi lần. Ở 6%, Knight đạt 1,245× MP hồi trong phòng thường và 1,574× trong phòng hộ vệ. Giảm tỷ lệ hồi vẫn để Acolyte ở 1,528× trong phòng thường. |
| Ember Wick | Tăng 15% sát thương riêng cho Burning của món cho kết quả từ 1,183× đến 1,819× sát thương Burning biên ở phòng hộ vệ, tùy đội. |
| Quickcharge Rune | Bớt hai lượt hồi chiêu kỹ năng và giãn hồi chiêu Artifact từ hai lên ba hoặc bốn lượt. Mage của Bulwark đặt thêm debuff ở phòng hộ vệ, nhưng Warlock của Oath mất đóng góp HP biên dương. |
| Phantom Step | Kéo dài thời gian giữ đòn trả từ hai lên ba lượt gần như không đổi kết quả. Tăng thêm sức đòn trả lên 110% vẫn chỉ đạt 1,130× đóng góp HP biên ở phòng hộ vệ của Knight. |
| Surgeon’s Ledger | Giảm hồi chiêu Artifact từ ba xuống hai lượt, giữ mức khuếch đại hồi máu 40%. Acolyte đạt 1,242× ở phòng thường và 1,572× ở phòng hộ vệ. |
| Red Glass Ampoule | Giảm giới hạn còn hai lần mỗi phòng và thử hệ số 55–65%. Mức đóng góp HP thay đổi ở quá ít nhóm trong mẫu trận này để xác lập giá trị. Các mẫu đối chứng trước đó vẫn cho thấy chênh lệch giữa sát thương tức thời và sát thương Bleeding mất đi. |
| Runner’s Ankle Cord | Kết hợp Speed +2 đến +4 với mức thưởng Attack khi có momentum 21–24%. Nhóm Ninja ở phòng thường đạt 1,318–1,328× khi Speed +4. Archer ở phòng hộ vệ giữ 1,000×. |
| Signal Whistle | Thử Speed +3 đến +6 và mức thưởng sát thương 30–34%. Ở 31%, phòng thường đạt 1,031× đóng góp HP biên, phòng hộ vệ đạt 1,307×. Ở mỗi hệ số sát thương, các mức Speed thử cho cùng đóng góp HP. |

### Đối chiếu hiệu ứng theo lượt trong trận

Chạy `bun run tools/curve/forge-candidates.ts` để so ba cấu hình không có Artifact, có Artifact gốc và bản thử tăng một lượt. Mỗi cấu hình dùng cùng tám seed, tám tầng từ 5 đến 95, cả phòng thường lẫn phòng hộ vệ và ba cặp đội hình–người mang cho mỗi món. Người mang Sharp Claw ưu tiên đánh thường. Ember Wick khởi đầu ở 75 Faith để thỏa điều kiện kích hoạt.

Chỉ số DoT lấy lượng HP mất ở đầu vòng qua bộ xử lý chiến đấu, có tính số cộng dồn, lá chắn và HP còn lại. Mỗi mức đóng góp được tính bằng cách trừ lượng HP mất ở cấu hình không có Artifact, gồm cả các hiệu ứng cùng họ vốn đã có trong đội hình. Báo cáo cũng hiện lượng sát thương quy trực tiếp cho từng bản Artifact. Ở phòng hộ vệ, Venomous Dagger của Archer đội Oath đạt 1,095× theo mức đóng góp chênh lệch của cả họ Poison, trong khi sát thương trực tiếp từ món đó giảm từ 1.309 xuống 1.225 HP (0,936×). Cả hai số đo được dùng để xét nâng cấp.

| Ứng viên | Phòng thường | Phòng hộ vệ |
|---|---|---|
| Sharp Claw, 2 → 3 lượt | 1,029–1,153× | 1,307–1,342× |
| Venomous Dagger (Relic), 2 → 3 lượt | 1,000–1,085× | 1,095–1,165× ở nhóm có đóng góp gốc dương. Rogue của Bulwark có đóng góp gốc −200 HP so với đối chứng. |
| Ember Wick, 2 → 3 lượt | 0,933–1,019× | 1,280× với Mage của Bulwark và 0,681–0,712× ở hai đội dùng Warlock. |

Sharp Claw đạt 1,233× sát thương Bleeding biên khi gộp số trận bằng nhau ở hai loại phòng. Khi tính phòng thường với trọng số gấp đôi, cùng mẫu đó còn 1,190×. Kết quả gộp phụ thuộc vào tần suất đi qua từng loại phòng.

Quickcharge Rune cũng được thử tăng mức giảm hồi chiêu từ một lên hai lượt trên cùng bộ tầng và seed. So với cấu hình không có Artifact, số lần dùng kỹ năng tốn MP đặt được debuff tăng từ 5 lên 15, từ 22 lên 25 và từ 28 lên 38 ở phòng thường. Ở phòng hộ vệ, các mức tương ứng là 65 lên 70, 53 lên 72 và 31 lên 60. Mẫu chỉ đếm kỹ năng thường có hồi chiêu ban đầu từ hai lượt và thực sự đặt được debuff. Dùng kỹ năng nhiều hơn có thể thay thế hành động khác và tốn thêm MP, nên số lượt dùng chưa xác định được giá trị toàn món.

Bốn mức thử này đều chưa đủ điều kiện mở nâng cấp.

### Ca đối chiếu phòng thủ và thanh tẩy

| Hồ sơ | Thay đổi ở +1 | Kết quả tham chiếu |
|---|---|---|
| Iron Heel | DEF D(8,17.5), giảm 33% sát thương khi kẻ địch nhanh hơn. Speed −1 giữ nguyên. | Lợi thế HP ròng đạt 1,247× trước quái thường và 1,260× trước boss qua 768 ca trao đổi đòn. Mẫu dùng thứ tự Speed thực tế và kết thúc khi một bên gục. |
| Torn Lock-Plate | DEF D(13,22.5), lá chắn 16% HP tối đa cơ bản. Giữ đúng một lần thanh tẩy bổ sung. | Lợi thế HP ròng đạt 1,227× qua 216 ca Purify, gồm cả trường hợp không còn trạng thái thứ hai và trường hợp tránh mất lượt vì Stun. Đồng đội thanh tẩy người mang cũng kích hoạt món. |
| Unbroken Seal | HP S(50,20), DEF D(18,30) và giảm 31,2 Fear. Lượt hủy trạng thái giữ nguyên. | Đạt 1,227–1,265× theo nhóm trạng thái trong 180 ca chịu áp lực Fear. Mẫu tính HP còn lại và sát thương kỳ vọng sau ảnh hưởng của Fear lên độ chính xác và lượt đánh. |
| Guardian’s Unburnt Ember | DEF D(13,25), hồi 2,8% HP cơ bản + 50% HP thực mất khi đỡ đòn. Giữ ngưỡng bắt đòn, giới hạn mỗi phòng và giảm 5 Fear. | Lợi thế HP đạt 1,296× trước quái thường, 1,220× trước boss qua 3.456 ca đổi mục tiêu đòn đánh. Ba nhóm HP đồng đội cho 1,210–1,285×. |
| Split Hourglass | ATK S(5,12.5). Giữ mức −2 Speed và thời hạn hiện tại. | Đạt 1,217–1,241× qua 768 ca. Nhóm món đồ thực sự đổi ai hành động trước đạt 1,232×. |





Một mẫu khác của Runner’s Ankle Cord giữ thưởng Attack lúc có momentum ở 20% và thử tăng Speed thường trực từ +2 lên +3 và +4. Mẫu gồm 192 ca đối chứng tại các tầng 10, 30, 65 và 95, tính HP địch mất trừ HP đội mất trong bốn vòng đầu. +3 giữ ngang hoặc giảm giá trị ở mọi nhóm. +4 đạt 1,315× khi Ninja của Conjurers đánh ở phòng thường, giữ ngang với Archer của Oath ở phòng hộ vệ, và có đóng góp HP bằng không hoặc âm ở các nhóm còn lại. Cả hai mức đều chưa đủ cơ sở mở nâng cấp.

### So sánh tier liền kề

`bun run tools/curve/artifacts.ts --encounters` chạy thêm 160 trận cho bốn cặp món tier thấp +1 và món tier cao bậc gốc. Mỗi cặp giữ cùng người mang, seed và tầng. Số trận thắng của món tier thấp và tier cao lần lượt là 19–19 với Iron Gauntlet và Ancient Sword, 15–15 với Charm of Life và Eternal Vial, 18–19 với Heart of Stone và Armor of Wholeness, 15–15 với Thunder Totem và Stormglass Orb. Không trận nào hết giới hạn lượt. Công cụ ghi riêng HP và số vòng.

### Chi phí Forge qua nhiều tầng

Chạy `bun run tools/random-play/forge-economy.ts 1 4`, rồi lặp lại với tầng bắt đầu 29 và 59. Cùng seed Bulwark bắt đầu ở cấp 25, 50 và 72 để có thể tới hai mốc Forge trong mỗi lượt. Mỗi nhóm dùng giao diện thật với ba cách chơi gồm bỏ qua, chọn mục tiêu rồi ưu tiên coin, và chọn mục tiêu rồi ưu tiên Artifact. Khi mục tiêu đã chọn thiếu vật liệu, bộ điều khiển có thể chuyển sang coin. Công cụ dùng loot, Merchant và phần thưởng boss của lượt chơi, rồi so biên nhận với chênh lệch coin và trang bị thực tế.

Cả chín lượt đều sang được tầng kế tiếp sau Forge thứ hai. Sáu mốc đã kiểm tra là tầng 5, 10, 30, 35, 60 và 65. Trong 18 lần ghé có sáu lần bỏ qua và 12 lần tôi luyện. Bảy lần dùng coin tốn tổng cộng 270 coin. Năm lần dùng vật liệu tiêu hao năm Artifact. Có bốn lần thành công, sáu lần giữ nguyên và hai lần phá hủy mục tiêu. Năm món vật liệu có giá mua tham chiếu 420 coin nếu định giá theo tier tại Merchant. Trả coin cho cùng các mục tiêu sẽ tốn 210 coin. Đây là phép so chi phí cơ hội theo tier, còn giá trị của từng món phụ thuộc đội hình.

Hai lần phá hủy xảy ra trên cùng seed và cùng mục tiêu đầu game. Lượt trả coin mất mục tiêu và 25 coin. Lượt trả bằng món mất cả mục tiêu và Pendant of Calm. Mẫu đối chiếu cho thấy sự khác nhau giữa hai kiểu thanh toán. Tỷ lệ lựa chọn tự nhiên, mức hao hụt và cân bằng một chiến dịch từ đầu đến cuối cần thêm seed và đội hình.

Các seed bổ sung cho thấy mức hao hụt khác nhau theo đội. Oath (seed 2, bắt đầu tầng 4) vượt tầng 10 ở cả ba phương án. Bốn lần tôi luyện cho hai lần nâng và hai lần giữ nguyên. Conjurers (seed 3, bắt đầu tầng 29) tới Forge tầng 30 ở cả ba phương án rồi thua ở tầng 31, kể cả hai lượt nâng thành công. Blight (seed 4, bắt đầu tầng 59) tới Forge tầng 60 sau bản sửa giao diện combat rồi thua ở tầng 61 ở cả ba phương án. Tempo (seed 5, bắt đầu tầng 59) thua trước lần ghé Forge đầu tiên ở cả ba phương án. Mười hai lượt bổ sung có 12 lần ghé Forge và tám lần thử, chia đều giữa coin và Artifact. Tổng phí coin là 185. Bốn lần nâng thành công và bốn lần giữ nguyên. Đây là kết quả từng nhóm đối chiếu. Công cụ báo riêng trận vượt 300 vòng, lượt thua và lượt chạm giới hạn 20.000 phím.

Hai seed đầu game bổ sung, Conjurers (8) và Blight (9), đều tới tầng 11 ở cả ba phương án. Có 12 lần ghé Forge, gồm bốn lần bỏ qua và tám lần nâng thành công. Năm lần thử tốn tổng cộng 145 coin và ba lần dùng Artifact. Hai cách trả phí dùng cùng lượt quay Forge nếu cùng seed và tầng.

Bắt đầu ở cấp 78 tại tầng 69, Bulwark (seed 6) ghé Forge tầng 70 ở cả ba phương án. Cả lượt bỏ qua lẫn lượt trả 50 coin đều thua ở tầng 73. Lượt dùng Artifact nâng thành công và tiến tới tầng 75, rồi thua trước khi mở Forge ở đó. Oath (seed 7) thua ở tầng 70 trước Forge với cả ba phương án. Cả hai lần thử ở tầng 70 đều nâng thành công. Mẫu bổ sung của Conjurers (seed 8), khởi hành từ đầu tầng 74, đều thua ở tầng 74 theo cả ba phương án.

Lệnh `bun run tools/random-play/forge-economy.ts 1 75 8 --guard-only` đưa cùng đội vào trận hộ vệ thực tế ở tầng 75, ở cấp 100 và có sẵn trang bị kiểm thử Forge. Cả ba lượt đều thắng hộ vệ, mở đúng một Forge và tiến tới tầng 76. Lượt trả coin mất 25 coin, lượt trả nguyên liệu mất Stone of Endurance, và cả hai lượt cùng seed đều nâng thành công Pendant of Calm. Lượt bỏ qua giữ nguyên cả hai loại chi phí. Mẫu này xác nhận giao dịch ở tầng 75 trong điều kiện kiểm soát. Khả năng tới Forge đó qua tuyến chiến dịch vẫn chưa được xác minh.

<!-- docs:intent-end -->

### Hồ sơ Burning và né đòn đã hiệu chỉnh

Ember Wick +1 tăng 25% sát thương Burning chỉ do chính bản sao đó gây ra. Giữ Faith 60, hai tick và ba lần mỗi phòng. 127 ca dùng HP, Defense và kháng thật của quái cho tỷ lệ 1,253 ở phòng thường và 1,280 ở boss.

Phantom Step +1 dùng hệ số đòn trả 125%, giữ né chắc chắn, cửa sổ hai lượt và cooldown ba lượt. Đối chiếu tính cả HP tránh mất và sát thương thêm, trừ mẫu không trang bị; phòng thường và boss nhận cùng trọng số tình huống. 768 ca hiệu chỉnh đạt 1,208; 864 ca độc lập đạt 1,286. Từng nhóm có thể ngoài dải: nhóm thường của bộ độc lập đạt 1,329; đây là độ nhạy theo đội hình, không phải cam kết mọi trận tăng 20–30%.

Surgeon’s Ledger +1 tăng hồi HP cho người đang chịu trạng thái từ 40% lên 68%, giữ tẩy đúng một trạng thái và cooldown ba lượt. Tham chiếu tính HP hồi thêm cùng HP tránh mất và đòn đánh được khôi phục nhờ tẩy trong ba lượt kế; cùng trọng số cho ba người hồi, ba người nhận, ba mức HP và sáu nhóm trạng thái. 486 ca hiệu chỉnh đạt 1,250; 324 ca độc lập đạt 1,247. Từng nhóm vẫn có độ nhạy riêng (Corroded 1,612, Stunned 1,139).

### Năm hồ sơ tiện ích cuối và trọng số tham chiếu

Giới hạn riêng ở +1 chỉ ghi đè quy tắc có tên sẵn. Bản gốc và khóa lịch sử kích hoạt giữ nguyên; nâng bậc không reset số lần dùng hoặc cooldown đã lưu.

| Hồ sơ | Tham chiếu và trọng số | Hiệu chỉnh / mẫu độc lập |
|---|---|---|
| Scholar’s Insight | 150 tổ hợp lớp, cấp, người nhận và trạng thái MP; cân bằng hai/ba lần buff có trả MP. Dùng chi phí kỹ năng thật, MP thiếu và trần hoàn chung. Cấp 1/20/60/100 để hiệu chỉnh, 10/35/80 để đối chiếu. +1 giữ 6%, tăng giới hạn lên ba lần mỗi phòng. | 1,234 / 1,222; 300 phép so sánh ngắn/dài. |
| Quickcharge Rune | Tám kỹ năng debuff trả MP, ba cặp tầng/cấp, 24 seed chia đều hai tập; trường hợp sáu/mười hai lượt có cùng trọng số tình huống. Đếm sự kiện debuff thường thực sự thành công qua resolver; vẫn tính MP tiêu và lần áp hụt. +1 hồi hai lượt cooldown, kích hoạt mỗi ba lượt chủ nhân. | 1,227 / 1,228; 1.152 phép so sánh. |
| Signal Whistle | Knight/Acolyte đi cùng Rogue/Mage/Viking; bốn đối thủ thường/boss, bốn tầng và bốn seed mỗi tập. Tính sát thương trừ HP mất trong bốn vòng so với không trang bị, gồm Speed sẵn có. +1 tăng sát thương cảm hứng 28%, kích hoạt mỗi hai lượt. | 1,246 / 1,233; 768 phép so sánh. |
| Runner’s Ankle Cord | Thứ tự thật và sát thương sau lần hạ địch hợp lệ; mục tiêu đầu bị thương, các mục tiêu sau đầy HP; hai/năm lượt. Cân bằng nhóm lớp, tầng, thời lượng và loại đối thủ; lấy trung bình archetype trong từng nhóm. Seed 17/tầng 10–35 để hiệu chỉnh, seed 97/tầng 65–100 để đối chiếu. +1 Momentum 29%, giữ Speed +2 và nhịp hai lượt. | 1,289 / 1,234; gộp 1,257; 1.048 phép so sánh. |
| Red Glass Ampoule | Lấy cơ hội kết liễu từ trận Bleeding có seed. Trạng thái đối chiếu riêng chạy finisher và giới hạn dùng thật cho từng bậc, giữ nguyên diễn tiến lấy mẫu. Tính HP thanh hiện tại được kết liễu sau khi trừ tick Bleeding kế tiếp vốn có ở đòn không tăng; giữ cả cơ hội giá trị bằng không và kiểm tra tiêu đúng một stack. +1 hệ số 55,5%, một lần mỗi phòng. | 1,251 / 1,247; 5.522 / 5.402 cơ hội. |

Tỷ lệ gộp là tổng đóng góp +1 có trọng số chia cho tổng đóng góp bậc gốc theo cùng trọng số; không lấy trung bình các tỷ lệ riêng. Scholar không hồi thêm trong phòng chỉ buff hai lần. Runner gần như không tăng ở nhóm trận ngắn và có thể vượt dải ở nhóm quái thường. Nhóm Ampoule ngắn của bộ hiệu chỉnh đạt 1,348. Các trận tự nhiên có kích hoạt Ampoule quá thưa có đóng góp gốc bằng không hoặc âm, nên không dùng để chuẩn hóa tỷ lệ. Gate của món đo cơ hội kết liễu đã khai báo; không phải lợi ích toàn chiến dịch. Không hồ sơ nào cam kết mọi đội hình hoặc mọi phòng đều tăng 20–30%.
