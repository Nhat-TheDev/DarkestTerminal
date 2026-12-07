# Rà soát toàn bộ thiết kế gameplay Artifact — 1.3.0

> Bản review lịch sử: các nhận xét bên dưới mô tả quy tắc tại thời điểm rà soát. Cơ chế bậc 0 và +1 hiện hành nằm trong spec làm lại và Forge liên kết; ví dụ và kết luận bên dưới có thể không còn áp dụng.


Bản dịch tiếng Việt của [artifact-review-1.3.0.md](artifact-review-1.3.0.md). Giữ nguyên tên riêng và định danh để đối chiếu với game.

Phạm vi: **101/101 ID Artifact**, mỗi món đều được một subagent đánh giá riêng. Các nhóm: **54 Common/Rare**, **33 Unique**, **14 Epic**. Mỗi mục đều có mục đích, bằng chứng class/skill thực tế, tình huống có thể xảy ra dựa trên danh mục game, lợi ích tăng thêm về cơ chế, khác biệt khi cạnh tranh ô trang bị và đánh giá rõ ràng.

Cơ chế chuẩn: [Spec làm lại Artifact](artifact-rework-1.3.0.vi.md).
Điều kiện Forge và thay đổi bậc1: [Spec lò rèn sau boss](artifact-forge-1.3.0.vi.md). Review này mô tả bậc0; rèn không thêm lại chỉ số tĩnh đã bỏ.

Đây là phân tích thiết kế dựa trên repository, chưa phải bản làm lại Artifact đã được triển khai hay kết quả chơi thử. Các ví dụ số là phép tính xác định từ dữ liệu thực tế và quy tắc đề xuất, không phải chiến thắng hay tần suất đã quan sát được, cũng không khẳng định bộ trang bị tối ưu. Các cuộc chạm trán được dẫn có trong danh mục; hệ thống sinh màn không bảo đảm chúng xuất hiện trong mọi phòng.

Các phần riêng giữ lại phát hiện của subagent đối với quy tắc đã được rà soát. Khi phát hiện dẫn đến sửa đổi, **Kết luận sau rà soát** và **Cơ chế hiện tại** trình bày kết quả đã áp dụng. Kết luận SỬA ban đầu ghi lại lý do của bản sửa đã áp dụng, không phải đề xuất chưa xử lý. GIỮ có thể kèm giới hạn tương thích rõ ràng; món chuyên dụng không cần phù hợp mọi đội hình.

## Phạm vi và bằng chứng

| Nhóm rà soát | Số ID được đánh giá riêng | Yêu cầu bằng chứng |
|---|---:|---|
| Common/Rare | 54 | Mục đích, class/skill thực sự phù hợp, cuộc chạm trán/phòng, lợi ích tăng thêm, khác biệt khi cạnh tranh ô trang bị, kết luận |
| Unique | 33 | Cùng sáu trường; kiểm tra tăng trưởng giữa game/trạng thái/thứ tự lượt |
| Epic | 14 | Cùng sáu trường; ngưỡng chi phí cuối game, vòng đời triệu hồi, giảm hồi chiêu có ý nghĩa |
| Tổng | **101** | Không thiếu hoặc lặp danh tính |

HEAD của repository dùng làm bằng chứng mã nguồn: `b706d98067b76cfea095576de04ce5a172f5ce2b`. Các file thiết kế là thay đổi trong workspace; mã hash này xác định mã nguồn gameplay nền, không phải commit chứa báo cáo này. Checksum mã nguồn tại thời điểm tổng hợp báo cáo nằm bên dưới để có thể xác định rõ khi thay đổi dữ liệu khiến ví dụ không còn đúng.

### Các nguồn tham chiếu chung

- [Class](../../data/classes.json), [hiệu ứng trạng thái](../../data/status-effects.json), [triệu hồi](../../data/summons.json): cấp skill, cờ, chọn mục tiêu, chi phí, thời lượng và hành động triệu hồi thực tế.
- [Quái vật](../../data/monsters.json), [skill quái vật](../../data/monster-skills.json), [chủng loài](../../data/monster-races.json): các cuộc chạm trán, đòn đánh, buff và giới hạn kháng có thể xuất hiện.
- [Chiến đấu](../../src/engine/combat.ts), [bộ xử lý hiệu ứng](../../src/engine/resolver.ts), [nhận đòn thay](../../src/engine/interception.ts): thứ tự xử lý thực tế, loại đòn đánh, thay đổi HP, DoT đầu vòng đấu và hồi chiêu cuối vòng đấu.
- [Sinh tồn](../../src/engine/survival.ts), [đội hình](../../src/engine/party.ts), [cân bằng](../../data/balance-config.json), [tăng trưởng](../../data/level-growth.json), [trọng số tăng trưởng](../../data/growth-weights.json): áp lực tài nguyên, ngưỡng, chỉ số tham chiếu và phép tính cụ thể.

## Các sửa đổi đã áp dụng và giới hạn chính xác

Lượt rà soát toàn bộ đã sửa hoặc làm rõ **22 mục** mà không đổi tên hay xóa món nào. Tổng theo tier vẫn là **18 Common / 36 Rare / 33 Unique / 14 Epic**.

| Artifact | Xử lý đã áp dụng |
|---|---|
| [Sharp Claw](#sharp-claw) | Gắn nhãn đúng vai trò Basic Bleeding thay vì Opening; giữ cơ chế gây trạng thái bằng đòn đánh cơ bản với ba lần dùng. |
| [Hunter's Tally Stick](#hunters-tally-stick) | Cộng 30 điểm phần trăm vào khả năng bỏ qua Defense của skill đã xử lý, giới hạn 0–100%, Defense thường còn lại tối thiểu bằng không; shell/miễn nhiễm vẫn được bảo vệ. |
| [Ember Wick](#ember-wick) | Bỏ qua lần thêm Burning không làm thay đổi trạng thái trước khi thử áp dụng; lần thử có ý nghĩa nhưng bị kháng tuân theo quy tắc tiêu lượt trạng thái thông thường. |
| [Shackle of Hunger](#shackle-of-hunger) | Xóa câu không hoàn MP dư thừa; giữ rõ lợi ích cho đòn đánh cơ bản và hình phạt sát thương phải trả chi phí. |
| [Covenant of Ashes](#covenant-of-ashes) | Chỉ tiêu lần dùng trong phòng khi sát thương trực tiếp thực tế hoặc hồi HP hữu hiệu của skill được hưởng lợi; hành động chỉ gây trạng thái hay chỉ triệu hồi không đủ điều kiện. |
| [Worn Wooden Shield](#worn-wooden-shield) | Tự chặn hit đơn mục tiêu,6%H trần40%, CD2; không nhận thay, tăng Defense tạm thời hoặc bắt buộc Artifact thứ hai. |
| [Stitched Purse](#stitched-purse) | Phần thưởng tiền chiến đấu dương nay cho ít nhất 1 xu thưởng; giữ 20%, một lần hiệu ứng chung cho đội mỗi phòng, không khai thác bán đồ/event. |
| [Quickcharge Rune](#quickcharge-rune) | Việc giảm phải giúp chọn skill hợp lệ sớm hơn; không tiêu CD cho thay đổi số 1→0 vốn sẽ tự hết ở cuối vòng đấu. |
| [Heavy Guilt](#heavy-guilt) | Thay hút máu giống Fang bằng chuyển Fear nguyên tử và bảo toàn tổng, thực sự ngăn đồng đội vượt ngưỡng Fear tiếp theo; giữ R3 và gánh nặng Defense của lời nguyền. |
| [Child's Whittled Horse](#childs-whittled-horse) | Nêu rõ miễn nhiễm Fear của Paladin ngăn điều kiện thực sự mất lượt; chỉ có Defense không đủ để khẳng định tương thích với cơ chế đặc trưng. |
| [Executioner's Whetstone](#executioners-whetstone) | Giữ yêu cầu chỉ giảm 2 cho skill kết liễu và Artifact CD2; bỏ qua nếu không giúp dùng sớm hơn ở pha chọn lệnh tiếp theo, không chuyển sang skill khác. |
| [Worn Chalk Stub](#worn-chalk-stub) | Lọc mục tiêu hồi chiêu theo việc thực sự dùng sớm hơn ở pha chọn lệnh tiếp theo; không có mục tiêu hồi chiêu có ý nghĩa thì không tiêu lượt. |
| [Signal Whistle](#signal-whistle) | Chọn người đánh đã xếp lệnh và thực sự được giảm Fear thay vì ô đầu đội; hỗ trợ Prayer chậm bằng phương án dự phòng là người đã hành động và thời hạn hai lượt của người nhận. |
| [Red Glass Ampoule](#red-glass-ampoule) | Chỉ tiêu một stack khi cùng kết quả đòn đánh chuyển từ không kết liễu sang kết thúc thanh HP hiện tại; không lãng phí vào đòn quá nhỏ, đã kết liễu hoặc vẫn không kết liễu. |
| [Mirrored Buckle](#mirrored-buckle) | Nêu Requires shield source và vai trò tái sử dụng lá chắn; chỉ rõ nguồn lá chắn được đề xuất thực tế; Defense thường và Guard không phải lá chắn. |
| [Choirmaster's Baton](#choirmasters-baton) | CD3; dài1 lượt người mang;25% cộng5 điểm mỗi summon sở hữu thêm cho sát thương/hồi trực tiếp hợp lệ, buff totem hưởng nửa tỷ lệ12.5% cộng2.5 điểm; loại DoT/HoT. |
| [Eternal Scholar's Tome](#eternal-scholars-tome) | Bỏ điều kiện một lần trả đạt 15% MP cơ bản không thể đạt; giữ phân phối lại 50% chi phí đã trả ổn định, CD3 và không tự hoàn cho mình. |
| [Unbroken Seal](#unbroken-seal) | Tính cả Fear tăng thông thường từ môi trường chiến đấu lẫn đòn thù địch; loại vòng lặp tự trả/chuyển Fear do Artifact. |
| [Loom of Last Breaths](#loom-of-last-breaths) | Chọn người nhận gốc có tỷ lệ HP trước hồi thấp nhất trong các lần hồi thực sự đủ điều kiện, thay vì ô đầu đội. |
| [Heart of the Furnace](#heart-of-the-furnace) | Tích lũy HP thực mất bởi sát thương trực tiếp thù địch qua nhiều hành động đến nhiệt 15%H, thay vì đòi một đòn cực lớn. Giữ 3 lần bùng nổ hữu hạn mỗi phòng, fire65%A và nguồn hiệu ứng kết thúc chuỗi kích hoạt. |
| [Clock Without Hands](#clock-without-hands) | Yêu cầu ít nhất một hồi chiêu khác thực sự được dùng sớm hơn (thường còn >=2); giữ giảm 2 và hoàn 30% chi phí thực trả. |
| [Crown of the Unburied](#crown-of-the-unburied) | Dùng 90%P với loại magic khai báo rõ để Shadow Clone của Ninja có lợi ích vòng đời thực tế; Summoner vẫn tận dụng gói MAG đầy đủ hơn. |

Các sửa đổi chung cũng ảnh hưởng mọi build tương thích:

- Sát thương/hồi phục DoT/HoT xảy ra ở ĐẦU vòng đấu, không phải cuối vòng. Điều chỉnh chỉ số và hồi chiêu skill nhân vật giữ nguyên các bước cuối vòng đấu thực tế.
- Giảm hồi chiêu sau hành động phải thực sự thay đổi một lựa chọn lệnh hợp lệ trong tương lai, không chỉ số hiển thị trước khi tự đếm giảm.
- Điều kiện magic/physical của Artifact dùng cờ magic thực của từng đòn đã xử lý, gồm ghi đè theo từng xúc xắc của Jester; tên nguyên tố không thay thế metadata đó.
- Tập mục tiêu hợp lệ của người chơi vẫn là tập kẻ địch còn sống/có thể chọn hiện tại. Không tự thêm ô lưới, kề nhau hoặc hạn chế tấn công hàng trước/sau.
- Loại fire/magic/poison đã khai báo vẫn giữ nguyên ngay cả khi P chọn Attack làm chỉ số tính hệ số.
- Miễn nhiễm class, hồi HP thực tế, lá chắn, số lần dùng hữu hạn theo phòng và trần chi phí đã trả giới hạn giá trị thực. Các giới hạn được nêu rõ thay vì che bằng mức tối đa lý thuyết.

Kiểm tra tăng trưởng theo cấp của cả 12 class cho thấy **không skill đã mở khóa nào** đạt chi phí bằng 15% maxMP cơ bản của chính class ở cấp 46,60,75 hoặc100. Đó là lý do bỏ điều kiện cũ của Tome. Ở cấp60 Mage có G189/M394 cơ bản, gói chỉ số cho +45G/+79maxMP, và Lightning Storm thực trả17MP cho lượng chuyển danh nghĩa8MP trước khi phân bổ theo MP thiếu/trần dùng chung. Không suy ra kết quả trận đấu từ các số này.

## Rà phạm vi sử dụng của toàn bộ 101 ID

Lượt rà này tách **ai thực sự mang món đó có ích** khỏi **đồng đội nào tạo được điều kiện kích hoạt**. Mỗi mục bên dưới đều có kết quả rà phạm vi. Class thứ hai trên lý thuyết chưa đủ nếu chỉ có ultimate, không tạo đầu ra hành động đáng kể hoặc chỉ dùng một phần nhỏ bộ hiệu ứng. Khi có vấn đề phạm vi, kết luận tại đây thay thế kết luận GIỮ trước đó; các phân tích cũ vẫn ghi nhận quy tắc đã được đánh giá.

**Đã áp dụng:** Worn Wooden Shield chặn một phần hit đơn mục tiêu có trần cho mọi class, CD2, không cần món khác. Baton nay điều phối1 lượt người mang với CD3: sát thương skill/đánh thường/nổ và hồi trực tiếp dùng hệ số đầy đủ, buff totem dùng nửa tỷ lệ; loại DoT/HoT cùng đầu ra khác. **Tám mục khác cần mở rộng phạm vi.** Hướng bên dưới là đề xuất review; công thức danh mục của chúng chưa thay đổi, chờ thiết kế sửa cụ thể. Chỉ thêm nhãn cảnh báo không giải quyết được hạn chế.

| Artifact | Giới hạn thực tế | Hướng đề xuất, chưa áp dụng |
|---|---|---|
| [Warden's Key](#wardens-key) | Nhận đòn thay tự nhiên chỉ có Knight; người mang khác cần thêm Artifact nhận thay. | Quá hẹp cho phần thưởng chung. Hướng sửa: giảm sát thương trước đòn đánh vào đồng đội đang được kỹ năng phòng thủ của người mang bảo vệ; có thể dùng Interpose của Knight, Prayer/Fortify của Acolyte, Smoke Cover của Ninja và bảo vệ khỏi chết Guardian Angel của Paladin. Buff tấn công không được tính là bảo vệ. |
| [Pallbearer's Chain](#pallbearers-chain) | Nhận đòn thay tự nhiên chỉ có Knight; hiệu ứng hồi HP không tự tạo điều kiện bảo vệ. | Hướng sửa: hồi HP sau đòn cho đồng đội còn sống được kỹ năng phòng thủ thực sự của người mang bảo vệ. Giữ người nhận là đồng đội được bảo vệ; không đổi thành hồi bản thân hoặc sao chép giảm sát thương của Warden. |
| [Dead King's Standard](#dead-kings-standard) | Nhận đòn thay tự nhiên chỉ có Knight; hiệu ứng giương cờ cho đội ở tier Epic bị khóa theo nó. | Hướng sửa: lấy sự kiện bảo vệ thực sự phát huy tác dụng từ kỹ năng phòng thủ của người mang làm nguồn giương cờ. Giữ hỗ trợ tấn công cho hành động kế tiếp, phân biệt với giảm sát thương Warden và hồi HP Pallbearer. Cần chốt sự kiện mở rộng cụ thể trước triển khai. |
| [Binding Spool](#binding-spool) | Summoner và Ninja có triệu hồi, nhưng bảo vệ clone cố định20HP, tồn tại hai hành động không tương đương duy trì đồng hành chủ động của Summoner. | Không coi hai class trên danh nghĩa là hai build hữu ích tương đương. Hướng sửa: mở liên kết sang đồng đội thực sự được bảo vệ; nếu chỉ hỗ trợ triệu hồi đồng minh thì vẫn là món phụ thuộc đội có Summoner. Chưa chốt cơ chế sửa cụ thể. |
| [Mirrored Buckle](#mirrored-buckle) | Không có skill class tự nhiên tạo HP lá chắn thực. Cơ chế đặc trưng bắt buộc có Artifact khác. | Hướng sửa: phản chiếu độc lập, chẳng hạn chuyển một phần HP thực mất do địch thành lá chắn có trần sau hành động, thay vì cần lá chắn cũ vỡ. Đây là hướng đề xuất, chưa phải công thức đã áp dụng; phải so với Charm of Life/Heart of Stone trước khi chốt. |
| [Torn Ritual Page](#torn-ritual-page) | Acolyte có Purify/Mass Heal lặp lại được; Plague Doctor chỉ có Total Plague là ultimate. | Class thứ hai chỉ dùng qua ultimate không tạo phạm vi lặp lại đủ rộng. Hướng sửa: xét vật phẩm tẩy trạng thái thực do người mang sử dụng hoặc lắng nghe skill tẩy của cả đội. Tẩy bằng item không trả MP: đổi thời hạn sang MP phải chốt nguồn tài nguyên, không được giả là hoàn chi phí skill theo trần chung80%. |
| [Worn Chalk Stub](#worn-chalk-stub) | Người mang có skill tẩy lặp lại thực tế chủ yếu là Acolyte; Doctor chỉ đủ điều kiện bằng ultimate. | Hướng sửa: tính cả vật phẩm tẩy do người mang dùng thành công; vẫn phải xóa trạng thái thật và giúp dùng skill sớm hơn ở giai đoạn ra lệnh. Giữ hồi CD khác với MP của Page và lá chắn đội của Salt. |
| [Threshold Salt Pouch](#threshold-salt-pouch) | Người mang có skill tẩy lặp lại thực tế chủ yếu là Acolyte; Doctor chỉ đủ điều kiện bằng ultimate. | Hướng sửa: tính cả vật phẩm tẩy do người mang dùng thành công; giữ một đợt lá chắn đội kết thúc chuỗi mỗi hành động và số lần hữu hạn trong phòng. Trạng thái tự hết hạn hoặc tẩy thất bại không đủ điều kiện. |

### Phân biệt món chuyên vai trò với phụ thuộc đội hình

- **Hồi HP:** Linen Wrist Wrap, Half a Chalice, Tethered Needle, Vigil Cloth, Surgeon's Ledger và Loom of Last Breaths có người dùng lặp lại thực tế ở Acolyte, Plague Doctor và Paladin. Paladin có baseMagicPower8 và Cross Slash dùng Magic, nhưng hồi theo HP không tăng theo MAG. Đánh giá chỉ số theo hành động dự định, không dựa giả định sai rằng Magic bằng không. Chuyên healer không đồng nghĩa khóa một class.
- **Giảm Fear:** Bundle of Undelivered Letters và Signal Whistle có hai nguồn lặp lại thật: Rally của Knight và Prayer của Acolyte. Miễn tác động Fear của Paladin không làm giảm Fear đồng đội.
- **Bleeding:** Throwing Knives/Shuriken Storm/Death Mark của Ninja là nguồn class tự nhiên duy nhất gán đúng trạng thái bleeding. Deep Wound của Viking là vết thương khi trúng đòn khác, không phải Bleeding. Bloodthirsty Blade, Surgeon's Hook và Red Glass Ampoule mang được trên người đánh khác nhưng đội cần Ninja hoặc nguồn Bleeding ngoài class; Vessel of the Black Tide còn cần Poison. Sharp Claw là đường tùy chọn, không bảo đảm rơi. Đây là giới hạn combo đội hình rõ ràng, không phải mọi class vật lý tự dùng được; giữ cơ chế người dùng đã chốt và hiển thị hạn chế khi chọn thưởng/trang bị.
- **Vòng đời triệu hồi:** Crown of the Unburied có hai đường tự nhiên có ý nghĩa: đồng hành Summoner và Shadow Clone Ninja hết hạn/chết; hệ số P cho Ninja lợi ích thật. Baton nay giúp Ninja qua sát thương nổ clone gốc, không dựa vào đánh thường có sức tấn công bằng không và không tăng Bleeding.
- **Giảm Defense:** Snapped Ritual Blade hợp nhiều người đánh vật lý và có nhiều nguồn đồng đội: Arcane Shred của Mage, Jeer của Jester, Crippling Shot của Archer, Sword Judgment của Knight, Weakened của Doctor và Searing Light của Paladin, cùng vật phẩm phá giáp. Breach của Knight không phải trạng thái giảm Defense.
- **Nhận tẩy trạng thái:** Torn Lock-Plate mang được trên mọi class nhận tẩy bằng skill thường; phụ thuộc đồng đội tẩy không đồng nghĩa chỉ Acolyte mang được. Phải hiển thị yêu cầu đội hình, không nói món tự hoạt động.
- **Gói Poison:** Sealed Retort có điều kiện skill của Doctor và Rogue, nhưng chỉ Doctor tận dụng trọn MAG. Đây là vấn đề thực tế của bộ hiệu ứng ngoài tám mục chính. Cho skill trực tiếp tốn MP khai thác mục tiêu đã Poison là hướng mở rộng cho đội pháp sư, chưa phải quy tắc đã áp dụng.

Nguồn kiểm tra: hiệu ứng các cấp skill và nội tại trong data/classes.json; HP, giới hạn hành động và sức tấn công triệu hồi trong data/summons.json; hành vi phòng thủ/trạng thái trong data/status-effects.json và src/engine/interception.ts. Guardian Angel bảo vệ khỏi chết (reviveHpPercent30), không phải giảm sát thương, HP lá chắn hoặc nhận thay. Việc không có nguồn tự nhiên được kiểm trên toàn bộ danh mục class hiện tại, không suy từ tên class. Đây vẫn là phân tích thiết kế, không phải playtest hoặc khẳng định cân bằng số cuối cùng.

## Rà ngân sách chỉ số của đủ 101 ID

Đã rà101/101:27 món bỏ toàn bộ,6 món gọn lại,68 món giữ bộ cũ. Danh mục cuối:28 món chỉ cơ chế và73 món có chỉ số tĩnh. Không đổi công thức cơ chế, giới hạn, hình phạt lời nguyền, độ hiếm hoặc danh tính món trong lượt này. Bộ một/hai/ba chỉ số đều hợp lệ khi ngân sách tổng hỗ trợ cùng vai trò; không ép xóa cơ chế sẵn có để đủ số món chỉ chỉ số.

Bỏ chỉ số là giảm sức mạnh thật, không phải bằng chứng ngang giá trị. Hệ số proc theo cơ bản giữ nguyên, trong khi sát thương/hồi thường, sinh tồn, chỉ số sinh summon và ngưỡng/trần theo HP/MP tối đa trang bị có thể đổi. Quyết định chỉ số từng món bên dưới và spec là hiện tại; phát hiện cơ chế trước đó giữ mục đích gốc.

| Artifact | Trước | Hiện tại | Lý do |
|---|---|---|---|
| [Worn Wooden Shield](#worn-wooden-shield) | DEF D(6,15). | Không có; chỉ cơ chế. | Chặn6%H có trần/CD2 là lý do phòng thủ độc lập; không cần thêm Defense thường trực hoặc cơ chế bảo vệ thứ hai. |
| [Sharp Claw](#sharp-claw) | ATK S(6,14). | Không có; chỉ cơ chế. | Ba lần gán Bleeding qua đánh thường tạo bản sắc; sát thương dùng quy tắc trạng thái thay vì Attack người mang. Bỏ ATK mở cả cách thiết lập bằng đánh thường vật lý và phép. |
| [Traveler's Ration](#travelers-ration) | HP S(25,15). | Không có; chỉ cơ chế. | Hồi HP/tiết kiệm Satiety theo phòng là tiện ích hành trình độc lập. HP cộng thêm cho người mang không cấp tài nguyên cho hai nhánh; lượng hồi10%H vẫn theo cơ bản. |
| [Copper Prayer Bead](#copper-prayer-bead) | MP S(10,12). | Không có; chỉ cơ chế. | Giảm Fear lặp lại có điều kiện Faith tạo vai trò; MP tối đa không cấp tài nguyên hoặc mở điều kiện giảm Fear miễn phí đầu lượt. |
| [Knotted Red Thread](#knotted-red-thread) | HP S(18,10). | Không có; chỉ cơ chế. | Hai lần hủy trạng thái hợp lệ chắc chắn là khả năng bảo vệ; HP dự phòng chung không cần để định hình hoặc mở cơ chế. |
| [Venomous Dagger (Relic)](#venomous-dagger-relic) | ATK S(8,16). | Không có; chỉ cơ chế. | Gán Poison và sát thương trạng thái độc lập với ATK người mang; điều kiện hành động trực tiếp còn cho pháp sư dùng. |
| [Vampiric Fang](#vampiric-fang) | ATK S(7,14). | Không có; chỉ cơ chế. | Chuyển sát thương thành hồi HP đã tạo vai trò duy trì cho mọi người đánh trực tiếp. Bỏ ATK cộng thêm thay vì ép cơ chế chuyển đổi nghiêng về chỉ số vật lý. |
| [Quickcharge Rune](#quickcharge-rune) | MP S(18,16). | Không có; chỉ cơ chế. | Hồi chiêu có ý nghĩa là lợi ích nhịp độ; MP thường trực là lợi ích tài nguyên riêng, không phải điều kiện cần để giảm CD. |
| [Worn Wedding Band](#worn-wedding-band) | HP S(35,18). | Không có; chỉ cơ chế. | Lá chắn cứu nguy lặp lại bảo vệ đồng đội khác và theo HP cơ bản của họ; HP thêm của người mang không liên quan giá trị đó. |
| [Half a Chalice](#half-a-chalice) | HP S(35,15). | Không có; chỉ cơ chế. | Chuyển35% hồi HP hiệu quả không chí mạng đã là lựa chọn healer hoàn chỉnh. HP người mang không tăng lượng chuyển hoặc chọn người nhận. |
| [Resonant Tuning Fork](#resonant-tuning-fork) | MAG S(12,24). | Không có; chỉ cơ chế. | Dấu nối đòn phép cho đội định hình hỗ trợ. MAG cá nhân thêm phần thưởng pháp sư chung thứ hai, không cần cho dấu. |
| [Bitter Root Charm](#bitter-root-charm) | HP S(30,14). | Không có; chỉ cơ chế. | Xóa trạng thái có hại thực lặp lại kèm hồi6%H đã tự hoạt động. Lượng hồi vẫn theo H cơ bản dù không cộng HP tối đa. |
| [Grave Salt Vial](#grave-salt-vial) | MAG S(10,20). | Không có; chỉ cơ chế. | Xóa buff theo danh sách hoạt động qua mọi người đánh trực tiếp thường. MAG không cải thiện tẩy buff và làm bộ hiệu ứng nghiêng không cần thiết về pháp sư. |
| [Cracked Bloodstone](#cracked-bloodstone) | HP S(45,20). | Không có; chỉ cơ chế. | Chuyển MP thành lá chắn định hình món. Bỏ HP dự phòng cộng thêm; ngưỡng theo HP tối đa hiện tại và trần lá chắn50% dùng mức tối đa trang bị thực thấp hơn, giữ nguyên công thức đã yêu cầu. |
| [Alchemist's Stopcock](#alchemists-stopcock) | MP S(18,18). | Không có; chỉ cơ chế. | Khuếch đại hồi phục từ vật phẩm hỗ trợ cả người cần HP hoặc MP; MP thường trực người mang là dự trữ thêm, không phải cơ chế hồi phục. |
| [Mourner's Bell](#mourners-bell) | HP S(35,16). | Không có; chỉ cơ chế. | Kill đã giảm Fear đồng đội. HP thêm cho người mang không tăng lượng giảm và không thuộc lợi ích tinh thần cho đội. |
| [Tethered Needle](#tethered-needle) | MAG S(10,18). | Không có; chỉ cơ chế. | Chuyển35% hồi HP hiệu quả sang lá chắn là lý do chọn. Bỏ ngân sách Magic thường cộng thêm; Paladin có Magic Power thực nhưng hồi theo HP và cơ chế chuyển này không cần chỉ số đó. |
| [Ember Wick](#ember-wick) | MAG S(10,20). | Không có; chỉ cơ chế. | Faith cùng gán trạng thái có hại thực mở hiệu ứng nguyên tố; sát thương trạng thái cố định không được tăng bởi MAG cộng thêm. |
| [Scholar's Insight](#scholars-insight) | MAG S(12,20). | Không có; chỉ cơ chế. | Buff đồng đội có ích có trả MP chuyển chi phí thực có trần sang MP đồng đội. MAG không tăng ngân sách đó và không hữu ích với mọi class hỗ trợ tự nhiên. |
| [Surgeon's Hook](#surgeons-hook) | ATK S(10,20). | Không có; chỉ cơ chế. | Quyền stack thứ sáu cá nhân và kéo dài thời hạn là chuyên môn của món; không phần nào tăng theo Attack thường trực. |
| [Serpent Ring](#serpent-ring) | ATK S(10,18). | Không có; chỉ cơ chế. | Lan Poison khi chết cùng phần trăm cho hành động kế tiếp tạo cơ chế. Không cần Attack thêm để lan Poison hoặc nối đòn phép. |
| [Phantom Step](#phantom-step) | SPD +3. | Không có; chỉ cơ chế. | Né chắc chắn một hit và trả đòn70%P đã có cả phòng thủ lẫn tấn công. SPD thêm là phần thưởng độc lập thứ ba, không cần cho cơ chế này. |
| [Bundle of Undelivered Letters](#bundle-of-undelivered-letters) | MP S(18,18). | Không có; chỉ cơ chế. | Lan giảm Fear thực cho đội là tiện ích. MP thêm cho người mang là dự trữ riêng, không nằm trong phép tính giảm Fear. |
| [Red Glass Ampoule](#red-glass-ampoule) | ATK S(12,22). | Không có; chỉ cơ chế. | Kết liễu hợp lệ chắc chắn đã tạo lý do chọn; ATK thêm khiến người kết liễu phép không tận dụng hết chỉ số không cần thiết. Bỏ ATK làm đổi sát thương hit thường và cửa sổ kết liễu tương ứng, không đổi quy tắc tiêu stack đã chốt. |
| [Surgeon's Ledger](#surgeons-ledger) | MAG S(14,22). | Không có; chỉ cơ chế. | Tăng hồi HP hiệu quả kèm tẩy thực đã là tiện ích hoàn chỉnh cho người bệnh có trạng thái xấu. Không cần MAG để healer theo HP dùng cơ chế. |
| [Borrowed Breath](#borrowed-breath) | MAG S(18,28). | Không có; chỉ cơ chế. | Tăng45% sát thương skill tốn MP cùng hiến tế3%H sẵn có định hình đánh đổi lời nguyền. Bỏ MAG mở build skill vật lý lẫn phép; giữ giá HP và giới hạn phòng. |
| [Sleepless Watch](#sleepless-watch) | HP S(40,18). | Không có; chỉ cơ chế. | Ngăn mất hành động theo lịch vì Fear kèm giảm10 Fear đã tạo cơ chế đặc trưng. HP thêm là bảo hiểm chung, không phải điều kiện cần. |
| [Split Hourglass](#split-hourglass) | SPD +1; ATK S(4,10). | ATK S(4,10). | Bỏ SPD+1, giữ nền vật lý nhỏ. SPD người mang cao hơn có thể làm hẹp cửa sổ mục tiêu đã hành động; không đổi debuff SPD địch thật. |
| [Runner's Ankle Cord](#runners-ankle-cord) | SPD +2; HP S(25,12). | SPD +2. | Giữ2SPD khởi đầu và toàn bộ đà Attack/Speed đã yêu cầu; bỏ HP thường trực cộng kèm không liên quan. |
| [Hourkeeper's Eye](#hourkeepers-eye) | SPD +2; ATK S(8,14). | ATK S(8,14). | Bỏ SPD+2 có thể đi ngược việc hành động sau địch; giữ Attack vừa phải cho vai trò người đánh chậm đã định hình. |
| [Festering Reliquary](#festering-reliquary) | HP S(45,20); MAG S(8,14). | HP S(45,20). | Giữ HP để chịu gánh nặng tự DoT thực; bỏ MAG vì không nhóm nào trong sáu DoT hoặc giảm30% DoT nhận tăng theo MAG. |
| [Clock Without Hands](#clock-without-hands) | SPD +2; MP S(25,20). | MP S(25,20). | Giữ MP để trả nhiều lần dùng skill; bỏ SPD+2 thưởng nhịp chủ động thêm khỏi cơ chế vốn đã hồi CD skill khác và MP thực trả. |
| [Covenant of Ashes](#covenant-of-ashes) | MAG S(18,26); HP S(40,14). | MAG S(18,26). | Giữ Magic hỗ trợ tấn công/hồi HP cho hướng pháp sư; bỏ HP cộng thêm không liên quan khỏi bộ Faith thấp. |

Giữ các bộ phối hợp: Armor of Wholeness ATK/DEF/HP; Immortal Heart HP/DEF; Eternal Scholar's Tome MAG/MP; Fused Twin Coins ATK/DEF; Heart of the Furnace ATK/DEF. Đây là tổ hợp có mục đích, không phải yêu cầu mọi món phải cho nhiều chỉ số. Baton, Retort, Purse, Vigil Cloth và Linen Wrist Wrap giữ lưu ý nền sức mạnh cụ thể trong quyết định từng món. Tám thiết kế mở phạm vi trước đó vẫn chưa chốt; bỏ chỉ số không giải quyết chúng.

## Đánh giá riêng của subagent

## Common và Rare — 54 mục
### iron-gauntlet

**Artifact:** Iron Gauntlet

- **Mục đích:** Duy trì đà tấn công vật lý qua các lượt tấn công thông thường.
- **Tương thích thực tế/bằng chứng:** Knight `breach`/`heavy-charge`, Rogue `knife-throw`/`backstab`, Archer `aimed-shot` trong `data/classes.json`; giảm sát thương vật lý là `src/engine/resolver.ts::mitigatedOffense`. Các ID tham chiếu trên nằm trong `data/classes.json`; quái/hiệu ứng trạng thái được nêu tên nằm trong `data/monsters.json`, `data/monster-skills.json` và `data/status-effects.json`.
- **Tình huống:** Knight đánh trúng Orc Brute bằng Breach, rồi hưởng lợi ở hành động vật lý tiếp theo thay vì dùng một phép đệm.
- **Lợi ích tăng thêm:** Thêm round(0.20 A) Attack tạm thời sau hành động kích hoạt, ngoài S(8,20). Ví dụ A=100 cho +20 Attack vào thành phần tấn công của lượt sau, không phải +20% cho đòn đã xử lý.
- **Khác biệt khi cạnh tranh ô trang bị:** Khác Warrior's Necklace, món này thưởng khi gây sát thương và tăng Attack; Necklace thưởng khi bị thương và khuếch đại toàn bộ một hành động trực tiếp sau đó.
- **Kết luận:** GIỮ. Nêu rõ kích hoạt không tăng chính đòn đó và đây là trang bị cho vai trò vật lý; không đòi chuỗi hành động tùy tiện.

- **Kết luận sau rà soát:** GIỮ NGUYÊN. Tính phù hợp cụ thể và các giới hạn trên hỗ trợ cơ chế hiện tại; điều này không xác nhận cân bằng số cuối cùng.
- **Rà phạm vi sử dụng:** Vai trò vật lý có nhiều class tấn công tự nhiên; xét bộ Attack, trạng thái mục tiêu và loại hit thật, không yêu cầu một class cụ thể.
- **Rà ngân sách chỉ số:** GIỮ Attack làm nền người đánh vật lý đã định hình. Nó tăng hit thường và khả năng kết liễu thật giữa lợi ích hữu hạn/có điều kiện; không tăng proc được ghi rõ theo A/P cơ bản. Chỉ số hiện tại: ATK S(8,20).

### worn-wooden-shield

**Artifact:** Worn Wooden Shield

- **Mục đích:** Chiếc khiên cũ tự hoạt động, làm nhẹ các đòn đơn mục tiêu lặp lại mà không ép người mang đổi kế hoạch hành động.
- **Tương thích thực tế/bằng chứng:** Cả 12 class có HP cơ bản và có thể bị đòn trực tiếp thông thường từ địch nhắm tới. Không cần nhận thay tự nhiên, skill lá chắn hoặc Artifact khác. Các bước hit/giảm sát thương/lá chắn trong combat.ts và resolver.ts cung cấp thời điểm xử lý hiện có; quy tắc chặn này là đề xuất, chưa phải code đang chạy.
- **Tình huống:** Mage gặp đòn đơn mục tiêu của Goblin và Paladin gặp hit đơn mục tiêu của boss đều dùng cùng một lần chặn khi sẵn sàng. Không cần bảo vệ người khác hoặc chờ bị thương trước.
- **Lợi ích tăng thêm:** CD 2 lượt người mang, không cộng Defense thường trực. Với H=500 và không có giảm sát thương Artifact khác, hit100/50/300 giảm30/20/30. Nếu D=100 và Artifact khác đã chặn25, chỉ chặn thêm15 theo trần chung40%.
- **Khác biệt khi cạnh tranh ô trang bị:** Padded Bracer dùng số lần hữu hạn trong phòng cho hit ít nhất15%H để giảm30%; khiên này chặn định kỳ một lượng cố định có trần, không cần ngưỡng đó. Heart of Stone tạo HP lá chắn tồn tại, còn Guardian's Scale tăng Defense tạm thời sau khi bị thương thực. Món này không dùng hai cơ chế đó.
- **Kết luận:** ĐÃ ĐỔI. Bỏ phụ thuộc Knight/nhận thay; giữ Common và CD, không cộng Defense thường trực.

- **Kết luận sau rà soát:** ĐÃ SỬA. Khi một hit trực tiếp đơn mục tiêu từ địch vốn sẽ trúng và gây sát thương dương lên người mang, chặn tối đa lượng sát thương bằng 6% H, nhưng không quá 40% sát thương đầu vào của hit đó.
- **Cơ chế hiện tại:** Khi một hit trực tiếp đơn mục tiêu từ địch vốn sẽ trúng và gây sát thương dương lên người mang, chặn tối đa lượng sát thương bằng 6% H, nhưng không quá 40% sát thương đầu vào của hit đó.
- **Rà phạm vi sử dụng:** ĐÃ ĐỔI: cả12 class tự dùng chặn hit đơn mục tiêu nhận vào; không cần nhận thay hoặc Artifact khác.
- **Rà ngân sách chỉ số:** BỎ TOÀN BỘ CHỈ SỐ TĨNH. Chặn6%H có trần/CD2 là lý do phòng thủ độc lập; không cần thêm Defense thường trực hoặc cơ chế bảo vệ thứ hai. Chỉ số hiện tại: Không có; chỉ cơ chế.

### charm-of-life

**Cơ chế hiện hành:** [Charm of Life](artifact-rework-1.3.0.vi.md#charm-of-life). Nội dung bên dưới ghi lại quy tắc cũ khi review.

**Artifact:** Charm of Life

- **Mục đích:** Bảo vệ khẩn cấp hữu hạn trước nguồn sát thương tiếp theo sau khi bị thương.
- **Tương thích thực tế/bằng chứng:** Tất cả class; Mage có HP cơ bản70 và Knight130 trong `data/classes.json`; hiện việc chết được xác nhận ở HP0 trong resolver/combat, nên lá chắn sau đòn không ngăn chết. Các ID tham chiếu trên nằm trong `data/classes.json`; quái/hiệu ứng trạng thái được nêu tên nằm trong `data/monsters.json`, `data/monster-skills.json` và `data/status-effects.json`.
- **Tình huống:** Mage sống sót sau đòn Orc Brute với HP dưới40% maxHP khi đã trang bị, trước khi quái khác hành động.
- **Lợi ích tăng thêm:** Một lá chắn mỗi phòng bằng0.15 H. Ví dụ H70 cho khoảng11 hấp thụ, cộng S(35,22) maxHP vĩnh viễn; không cứu được đòn chí mạng ban đầu.
- **Khác biệt khi cạnh tranh ô trang bị:** Heart of Stone tạo lá chắn trước đòn theo CD lặp lại; Charm phản ứng sau khi sống sót bằng số lần dùng hữu hạn trong phòng.
- **Kết luận:** GIỮ. Tên và vai trò phù hợp. Hiển thị nổi bật “sau khi sống sót” để tránh hứa sai khả năng cứu khỏi chết.

- **Kết luận sau rà soát:** GIỮ NGUYÊN. Tính phù hợp cụ thể và các giới hạn trên hỗ trợ cơ chế hiện tại; điều này không xác nhận cân bằng số cuối cùng.
- **Rà phạm vi sử dụng:** Không thấy yêu cầu chỉ một class trong điều kiện kích hoạt. Vẫn phải thỏa trạng thái chiến đấu, kẻ địch, tài nguyên và tương thích chỉ số đã nêu; không khẳng định mọi class có giá trị bằng nhau.
- **Rà ngân sách chỉ số:** GIỮ nền độ bền vừa phải hỗ trợ vai trò sinh tồn/bảo vệ giữa lợi ích có điều kiện hoặc hữu hạn. Nó tăng khả năng sống thực, không tăng độ lớn proc theo H/A/P cơ bản. Chỉ số hiện tại: HP S(35,22).

### small-mana-gem

**Cơ chế hiện hành:** [Small Mana Gem](artifact-rework-1.3.0.vi.md#small-mana-gem). Nội dung bên dưới ghi lại quy tắc cũ khi review.

**Artifact:** Small Mana Gem

- **Mục đích:** Giảm MP tiêu hao ròng lâu dài mà không yêu cầu luân phiên đánh cơ bản/hỗ trợ.
- **Tương thích thực tế/bằng chứng:** Mage `fireball` tốn5, Acolyte `heal`6, Knight `rally`9 ở rank1 trong `data/classes.json`; chi phí/kiểm tra xếp lệnh ở `src/engine/combat.ts`. Các ID tham chiếu trên nằm trong `data/classes.json`; quái/hiệu ứng trạng thái được nêu tên nằm trong `data/monsters.json`, `data/monster-skills.json` và `data/status-effects.json`.
- **Tình huống:** Acolyte liên tục hồi HP sau các cuộc chạm trán thông thường và giữ MP cho guard của tầng.
- **Lợi ích tăng thêm:** Hoàn dự kiến ceil(20% chi phí thực trả), chịu trần chung80%: các chi phí5/6/9 dự kiến hoàn1/2/2 MP khi sẵn sàng, mỗi2 lượt người mang.
- **Khác biệt khi cạnh tranh ô trang bị:** Ring of Focus đòi dành hành động đánh cơ bản và trả3 lần mỗi phòng; viên ngọc này hoàn từ việc hữu ích thông thường có trả chi phí theo CD.
- **Kết luận:** GIỮ. Phân bổ kết hợp phải gắn với khoản thực trả của cùng hành động; hành động không tốn chi phí không hoàn MP.

- **Kết luận sau rà soát:** GIỮ NGUYÊN. Tính phù hợp cụ thể và các giới hạn trên hỗ trợ cơ chế hiện tại; điều này không xác nhận cân bằng số cuối cùng.
- **Rà phạm vi sử dụng:** Không thấy yêu cầu chỉ một class trong điều kiện kích hoạt. Vẫn phải thỏa trạng thái chiến đấu, kẻ địch, tài nguyên và tương thích chỉ số đã nêu; không khẳng định mọi class có giá trị bằng nhau.
- **Rà ngân sách chỉ số:** GIỮ MP làm dung lượng trả trước cho skill/summon bên cạnh duy trì hữu hạn hoặc có điều kiện. Tăng MP tối đa không hồi MP khi trang bị hoặc tăng hồi được ghi rõ theo M cơ bản. Chỉ số hiện tại: MP S(18,22).

### sharp-claw

**Cơ chế hiện hành:** [Sharp Claw](artifact-rework-1.3.0.vi.md#sharp-claw). Nội dung bên dưới ghi lại quy tắc cũ khi review.

**Artifact:** Sharp Claw

- **Mục đích:** Cho người đánh cơ bản vật lý một cách mở Bleeding hữu hạn mà không cần Ninja trong đội.
- **Tương thích thực tế/bằng chứng:** Các đòn cơ bản miễn phí Knight `slash`, Rogue `stab`, Archer `quick-shot` trong `data/classes.json`; `data/status-effects.json#bleeding`; nhịp đầu vòng đấu trong `resolver.ts::tickDotEffects`. Các ID tham chiếu trên nằm trong `data/classes.json`; quái/hiệu ứng trạng thái được nêu tên nằm trong `data/monsters.json`, `data/monster-skills.json` và `data/status-effects.json`.
- **Tình huống:** Rogue đánh cơ bản một Cave Bear bền thay vì con rat đã sắp chết; sát thương lên HP cho phép vết thương kéo dài hai nhịp.
- **Lợi ích tăng thêm:** Một stack thêm ngân sách Bleeding thô mỗi nhịp6+2% maxHP mục tiêu trước phòng thủ trạng thái và kháng bleed của quái, với2 nhịp đầu vòng đấu còn lại. Ví dụ mục tiêu maxHP100 nhận8 thô/nhịp.
- **Khác biệt khi cạnh tranh ô trang bị:** Surgeon's Hook nâng/kéo dài họ trạng thái đã có; Claw cung cấp trạng thái ban đầu qua đòn cơ bản. Red Ampoule tiêu stack thay vì tạo stack.
- **Kết luận:** GIỮ, nhưng đổi nhãn Build nội bộ từ Opening sang Basic Bleeding. UI cần nêu hiệu quả bleed kém trên skeletal/wraith và thời điểm hai nhịp; không bảo đảm đây là lựa chọn boss hữu ích với mọi chủng loài.

- **Kết luận sau rà soát:** ĐÃ SỬA / LÀM RÕ. Gắn đúng vai trò Basic Bleeding thay vì Opening; giữ cơ chế gây trạng thái bằng đòn cơ bản với ba lần dùng.
- **Cơ chế hiện tại:** Sau khi đòn đánh cơ bản lấy đi HP địch, gây một stack Bleeding trong 2 nhịp cho mục tiêu đầu tiên bị mất HP và còn sống.
- **Rà phạm vi sử dụng:** Không thấy yêu cầu chỉ một class trong điều kiện kích hoạt. Vẫn phải thỏa trạng thái chiến đấu, kẻ địch, tài nguyên và tương thích chỉ số đã nêu; không khẳng định mọi class có giá trị bằng nhau.
- **Rà ngân sách chỉ số:** BỎ TOÀN BỘ CHỈ SỐ TĨNH. Ba lần gán Bleeding qua đánh thường tạo bản sắc; sát thương dùng quy tắc trạng thái thay vì Attack người mang. Bỏ ATK mở cả cách thiết lập bằng đánh thường vật lý và phép. Chỉ số hiện tại: Không có; chỉ cơ chế.

### stone-of-endurance

**Cơ chế hiện hành:** [Stone of Endurance](artifact-rework-1.3.0.vi.md#stone-of-endurance). Nội dung bên dưới ghi lại quy tắc cũ khi review.

**Artifact:** Stone of Endurance

- **Mục đích:** Tự hồi chậm lặp lại cho trận dài và hao mòn qua tầng.
- **Tương thích thực tế/bằng chứng:** Bất kỳ nhân vật dễ chịu đòn nào; Paladin `defiance` hút aggro, Knight Interpose chịu đòn; `survival.ts::fearGainForRound` nhân đôi tốc độ Fear cơ bản khi HP dưới60%. Các ID tham chiếu trên nằm trong `data/classes.json`; quái/hiệu ứng trạng thái được nêu tên nằm trong `data/monsters.json`, `data/monster-skills.json` và `data/status-effects.json`.
- **Tình huống:** Người bảo vệ sống sót với HP dưới60% và vẫn còn sống ở cuối lượt của mình trong trận guard dài hơn.
- **Lợi ích tăng thêm:** Mỗi lần sẵn sàng hồi0.08 H, CD4. Ví dụ H400 hồi32; duy trì HP cũng có thể thoát vùng tăng Fear dưới60%, nhưng còn tùy maxHP hiện tại thực tế.
- **Khác biệt khi cạnh tranh ô trang bị:** Eternal Vial hồi nhiều hơn ở ngưỡng khẩn cấp sâu hơn sau sát thương thù địch; Stone là sức bền cuối lượt dễ dự đoán, không cứu khỏi đòn chí mạng.
- **Kết luận:** GIỮ. Không có lý do phải cố ý lãng phí hành động; thiếu HP và cuối lượt là trạng thái chiến đấu thực sự.

- **Kết luận sau rà soát:** GIỮ NGUYÊN. Tính phù hợp cụ thể và các giới hạn trên hỗ trợ cơ chế hiện tại; điều này không xác nhận cân bằng số cuối cùng.
- **Rà phạm vi sử dụng:** Không thấy yêu cầu chỉ một class trong điều kiện kích hoạt. Vẫn phải thỏa trạng thái chiến đấu, kẻ địch, tài nguyên và tương thích chỉ số đã nêu; không khẳng định mọi class có giá trị bằng nhau.
- **Rà ngân sách chỉ số:** GIỮ nền độ bền vừa phải hỗ trợ vai trò sinh tồn/bảo vệ giữa lợi ích có điều kiện hoặc hữu hạn. Nó tăng khả năng sống thực, không tăng độ lớn proc theo H/A/P cơ bản. Chỉ số hiện tại: HP S(25,14).

### ring-of-focus

**Cơ chế hiện hành:** [Ring of Focus](artifact-rework-1.3.0.vi.md#ring-of-focus). Nội dung bên dưới ghi lại quy tắc cũ khi review.

**Artifact:** Ring of Focus

- **Mục đích:** Biến hành động dự phòng vốn miễn phí thành hồi MP hữu hạn.
- **Tương thích thực tế/bằng chứng:** Đòn cơ bản Mage `arcane-bolt`, Acolyte `smite`, Warlock `eldritch-bolt` và phép/hồi HP có chi phí trong `data/classes.json`; đánh cơ bản tách khỏi chi phí rank của class. Các ID tham chiếu trên nằm trong `data/classes.json`; quái/hiệu ứng trạng thái được nêu tên nằm trong `data/monsters.json`, `data/monster-skills.json` và `data/status-effects.json`.
- **Tình huống:** Acolyte thiếu6 MP cho Heal có thể dùng Smite trong khi đội hỗ trợ một lượt, rồi hồi HP sau.
- **Lợi ích tăng thêm:** Ba lần hồi mỗi phòng bằng0.07 M, không vượt MP thiếu. Ví dụ M100 cho7 MP mỗi lần, tối đa21, đủ cho một Heal rank-I mỗi lần kích hoạt.
- **Khác biệt khi cạnh tranh ô trang bị:** Khác Small Mana Gem, món này hồi MP ngay cả khi không trả MP, nhưng tốn cơ hội dùng hành động cơ bản và có số lần hữu hạn mỗi phòng.
- **Kết luận:** GIỮ. Đây là chuyên môn hóa đánh cơ bản có chủ ý, không phải điều kiện tiên quyết cho phép không liên quan; luôn hiển thị số lần còn lại trong phòng.

- **Kết luận sau rà soát:** GIỮ NGUYÊN. Tính phù hợp cụ thể và các giới hạn trên hỗ trợ cơ chế hiện tại; điều này không xác nhận cân bằng số cuối cùng.
- **Rà phạm vi sử dụng:** Không thấy yêu cầu chỉ một class trong điều kiện kích hoạt. Vẫn phải thỏa trạng thái chiến đấu, kẻ địch, tài nguyên và tương thích chỉ số đã nêu; không khẳng định mọi class có giá trị bằng nhau.
- **Rà ngân sách chỉ số:** GIỮ MP làm dung lượng trả trước cho skill/summon bên cạnh duy trì hữu hạn hoặc có điều kiện. Tăng MP tối đa không hồi MP khi trang bị hoặc tăng hồi được ghi rõ theo M cơ bản. Chỉ số hiện tại: MP S(12,15).

### warriors-necklace

**Cơ chế hiện hành:** [Warrior's Necklace](artifact-rework-1.3.0.vi.md#warriors-necklace). Nội dung bên dưới ghi lại quy tắc cũ khi review.

**Artifact:** Warrior's Necklace

- **Mục đích:** Chuyển một vết thương thực thành phản công cho chiến binh tuyến đầu.
- **Tương thích thực tế/bằng chứng:** Knight `engage`/`taunt`, Viking `frenzied-slash`, Paladin `defiance` trong `data/classes.json`; thay đổi HP do thù địch ở resolver/combat. Các ID tham chiếu trên nằm trong `data/classes.json`; quái/hiệu ứng trạng thái được nêu tên nằm trong `data/monsters.json`, `data/monster-skills.json` và `data/status-effects.json`.
- **Tình huống:** Knight aggro cao sống sót sau đòn goblin rồi dùng Heavy Charge vào nhóm.
- **Lợi ích tăng thêm:** Hai buff mỗi phòng cho +25% sát thương trực tiếp vào hành động gây sát thương thông thường thành công tiếp theo; ví dụ hành động thường80 thành100 trước các trần/làm tròn khác.
- **Khác biệt khi cạnh tranh ô trang bị:** Iron Gauntlet tạo đà công qua Attack; món này cho sát thương phản ứng với chấn thương hữu hạn và giúp cả đòn đánh vốn khiêm tốn của tank.
- **Kết luận:** GIỮ. Không phụ thuộc healer, không chuỗi skill bắt buộc và không khai thác tự gây thương có trả chi phí.

- **Kết luận sau rà soát:** GIỮ NGUYÊN. Tính phù hợp cụ thể và các giới hạn trên hỗ trợ cơ chế hiện tại; điều này không xác nhận cân bằng số cuối cùng.
- **Rà phạm vi sử dụng:** Không thấy yêu cầu chỉ một class trong điều kiện kích hoạt. Vẫn phải thỏa trạng thái chiến đấu, kẻ địch, tài nguyên và tương thích chỉ số đã nêu; không khẳng định mọi class có giá trị bằng nhau.
- **Rà ngân sách chỉ số:** GIỮ nền độ bền vừa phải hỗ trợ vai trò sinh tồn/bảo vệ giữa lợi ích có điều kiện hoặc hữu hạn. Nó tăng khả năng sống thực, không tăng độ lớn proc theo H/A/P cơ bản. Chỉ số hiện tại: DEF D(5,12).

### pendant-of-calm

**Cơ chế hiện hành:** [Pendant of Calm](artifact-rework-1.3.0.vi.md#pendant-of-calm). Nội dung bên dưới ghi lại quy tắc cũ khi review.

**Artifact:** Pendant of Calm

- **Mục đích:** Tự giảm Fear hữu hạn sau khi người mang trở thành Panicked.
- **Tương thích thực tế/bằng chứng:** Ngưỡng Fear40/70/100 và hình phạt trong `data/balance-config.json#combat`; `survival.ts::adjustFear`; nội tại Paladin bỏ qua hình phạt hiệu suất do Fear. Các ID tham chiếu trên nằm trong `data/classes.json`; quái/hiệu ứng trạng thái được nêu tên nằm trong `data/monsters.json`, `data/monster-skills.json` và `data/status-effects.json`.
- **Tình huống:** Mage có74 Fear đến cuối vòng đấu sau một vòng guard khó; giảm cố định5 có thể đưa về69 cho vòng tiếp theo.
- **Lợi ích tăng thêm:** Loại tối đa15 Fear/phòng, mỗi cuối vòng đủ điều kiện giảm5. Đúng70 thì không kích hoạt. Xuống dưới70 có thể bỏ hình phạt sát thương Panicked; không chữa ngay lượt đã mất.
- **Khác biệt khi cạnh tranh ô trang bị:** Copper Prayer Bead ngăn tích tụ khi Faith còn60+, trong khi Pendant vẫn hoạt động khi đuốc yếu và Fear cao.
- **Kết luận:** GIỮ — yêu cầu đã chốt của người dùng. Không khuyên đây là món cần thiết cho Paladin chỉ vì số Fear của Paladin tăng; nội tại đã bỏ qua hình phạt chiến đấu.

- **Kết luận sau rà soát:** GIỮ NGUYÊN. Tính phù hợp cụ thể và các giới hạn trên hỗ trợ cơ chế hiện tại; điều này không xác nhận cân bằng số cuối cùng.
- **Rà phạm vi sử dụng:** Không thấy yêu cầu chỉ một class trong điều kiện kích hoạt. Vẫn phải thỏa trạng thái chiến đấu, kẻ địch, tài nguyên và tương thích chỉ số đã nêu; không khẳng định mọi class có giá trị bằng nhau.
- **Rà ngân sách chỉ số:** GIỮ nền độ bền vừa phải hỗ trợ vai trò sinh tồn/bảo vệ giữa lợi ích có điều kiện hoặc hữu hạn. Nó tăng khả năng sống thực, không tăng độ lớn proc theo H/A/P cơ bản. Chỉ số hiện tại: HP S(18,10).

### travelers-ration

**Artifact:** Traveler's Ration

- **Mục đích:** Dùng dự trữ thức ăn để hồi giữa các phòng, hoặc kéo dài Satiety khi thức ăn gần hết.
- **Tương thích thực tế/bằng chứng:** `survival.ts::drainSatiety` và cân bằng sinh tồn10 cho combat/5 cho event, Exhausted dưới30; `game.ts::grantVictoryRewards` hiện tiêu hao trước khi tính lại chỉ số, nên đề xuất cần hook rõ ràng trước tiêu hao. Các ID tham chiếu trên nằm trong `data/classes.json`; quái/hiệu ứng trạng thái được nêu tên nằm trong `data/monsters.json`, `data/monster-skills.json` và `data/status-effects.json`.
- **Tình huống:** Ở Satiety49 trước tiêu hao, phòng combat mất8 thay vì10; ở50 thì chọn nhánh hồi HP.
- **Lợi ích tăng thêm:** Nhánh cao hồi0.10 H cho người mang đang hoạt động một lần mỗi phòng hoàn tất. Nhánh thấp tiết kiệm2 Satiety combat hoặc1 Satiety event; gần31 có thể trì hoãn vượt ranh giới kiệt sức30.
- **Khác biệt khi cạnh tranh ô trang bị:** Stone/Eternal hồi trong trận; Ration là lựa chọn hoàn tất phòng/kinh tế tuyến đường. Gộp trên toàn đội ngăn chồng bốn bản thành di chuyển gần miễn phí.
- **Kết luận:** GIỮ — yêu cầu đã chốt của người dùng. Cần triển khai đúng hoàn tất phòng, ảnh chụp trước tiêu hao và không cộng dồn toàn đội, không mô phỏng thành một lượt combat thêm.

- **Kết luận sau rà soát:** GIỮ NGUYÊN. Tính phù hợp cụ thể và các giới hạn trên hỗ trợ cơ chế hiện tại; điều này không xác nhận cân bằng số cuối cùng.
- **Rà phạm vi sử dụng:** Không thấy yêu cầu chỉ một class trong điều kiện kích hoạt. Vẫn phải thỏa trạng thái chiến đấu, kẻ địch, tài nguyên và tương thích chỉ số đã nêu; không khẳng định mọi class có giá trị bằng nhau.
- **Rà ngân sách chỉ số:** BỎ TOÀN BỘ CHỈ SỐ TĨNH. Hồi HP/tiết kiệm Satiety theo phòng là tiện ích hành trình độc lập. HP cộng thêm cho người mang không cấp tài nguyên cho hai nhánh; lượng hồi10%H vẫn theo cơ bản. Chỉ số hiện tại: Không có; chỉ cơ chế.

### cracked-scrying-glass

**Cơ chế hiện hành:** [Cracked Scrying Glass](artifact-rework-1.3.0.vi.md#cracked-scrying-glass). Nội dung bên dưới ghi lại quy tắc cũ khi review.

**Artifact:** Cracked Scrying Glass

- **Mục đích:** Tăng sức mạnh đòn đầu tiên của caster đã chuẩn bị vào mục tiêu chưa bị chạm tới.
- **Tương thích thực tế/bằng chứng:** Mage `fireball`/`fire-pillar`, Warlock `hex`, Plague Doctor `fire-vial` trong `data/classes.json`; Breach của Knight có ưu tiên lượt và có thể gây sát thương trước. Các ID tham chiếu trên nằm trong `data/classes.json`; quái/hiệu ứng trạng thái được nêu tên nằm trong `data/monsters.json`, `data/monster-skills.json` và `data/status-effects.json`.
- **Tình huống:** Mage mở vào Slime chưa bị thương trong phòng hai kẻ địch, hoặc còn kẻ địch thứ hai nguyên vẹn sau khi Rogue nhanh hơn đánh con đầu.
- **Lợi ích tăng thêm:** Hai lần mỗi phòng tăng +35% sát thương magic trực tiếp riêng cho mục tiêu cùng Magic S(8,20). Ví dụ đòn magic40 thành54 trước trần khác; không phải mọi mục tiêu AoE đều nhận bonus.
- **Khác biệt khi cạnh tranh ô trang bị:** Soot Lens tăng theo CD khi caster ở trạng thái tốt; Scrying Glass quan tâm kẻ địch nguyên vẹn và có số lần mở đầu hữu hạn.
- **Kết luận:** GIỮ. Nêu rõ sát thương nhỏ của đồng đội nhanh hơn hoặc DoT đầu vòng làm mất điều kiện đầy HP. Không hứa đòn đầu của đội tự động thuộc Mage.

- **Kết luận sau rà soát:** GIỮ NGUYÊN. Tính phù hợp cụ thể và các giới hạn trên hỗ trợ cơ chế hiện tại; điều này không xác nhận cân bằng số cuối cùng.
- **Rà phạm vi sử dụng:** Chuyên pháp sư với nhiều class tự nhiên, gồm Mage/Warlock/Jester khi hành động thực tế hợp lệ; không khóa một class.
- **Rà ngân sách chỉ số:** GIỮ Magic làm nền pháp sư tự nhiên cho sát thương/hồi thường giữa các kích hoạt giới hạn. Giá trị hành động thường vẫn tính trong ngân sách; proc theo G cơ bản không tăng từ Magic thêm này. Không xóa các hạn chế phạm vi hiện có. Chỉ số hiện tại: MAG S(8,20).

### chipped-cleaver

**Cơ chế hiện hành:** [Chipped Cleaver](artifact-rework-1.3.0.vi.md#chipped-cleaver). Nội dung bên dưới ghi lại quy tắc cũ khi review.

**Artifact:** Chipped Cleaver

- **Mục đích:** Giúp đòn kết liễu cơ bản lan sát thương vật lý sang đối thủ khác.
- **Tương thích thực tế/bằng chứng:** Rogue `stab`, đòn cơ bản Knight và Viking `axe-slash` trong `data/classes.json`; phòng thường có thể chứa nhiều đơn vị qua `data/floor.ts`. Các ID tham chiếu trên nằm trong `data/classes.json`; quái/hiệu ứng trạng thái được nêu tên nằm trong `data/monsters.json`, `data/monster-skills.json` và `data/status-effects.json`.
- **Tình huống:** Rogue kết liễu Goblin bị thương bằng Stab khi còn Goblin khác, tiết kiệm đòn có chi phí.
- **Lợi ích tăng thêm:** Tối đa2 đòn kết thúc chuỗi kích hoạt bằng0.55 A, áp dụng phòng thủ/kháng vật lý thường. Ví dụ A100 đóng góp thành phần tấn công55, không phải55 sát thương chuẩn.
- **Khác biệt khi cạnh tranh ô trang bị:** Khác Red Ampoule hoặc Hunter's Tally, món này cho giá trị sau khi giết và cần kẻ địch thứ hai có thể đánh tới, nên là đồ dọn nhóm chứ không phải kết liễu boss.
- **Kết luận:** GIỮ. Nêu rõ không có lợi ích khi còn kẻ địch cuối cùng đơn độc; không quảng bá là luôn đáng tin trong guard một địch.

- **Kết luận sau rà soát:** GIỮ NGUYÊN. Tính phù hợp cụ thể và các giới hạn trên hỗ trợ cơ chế hiện tại; điều này không xác nhận cân bằng số cuối cùng.
- **Rà phạm vi sử dụng:** Vai trò vật lý có nhiều class tấn công tự nhiên; xét bộ Attack, trạng thái mục tiêu và loại hit thật, không yêu cầu một class cụ thể.
- **Rà ngân sách chỉ số:** GIỮ Attack làm nền người đánh vật lý đã định hình. Nó tăng hit thường và khả năng kết liễu thật giữa lợi ích hữu hạn/có điều kiện; không tăng proc được ghi rõ theo A/P cơ bản. Chỉ số hiện tại: ATK S(6,14).

### padded-bracer

**Artifact:** Padded Bracer

- **Mục đích:** Giảm những cú đánh nặng không thường xuyên thay vì mọi đòn nhỏ.
- **Tương thích thực tế/bằng chứng:** Orc Brute `bone-breaker`, Cave Bear `maul`, Dark Knight `abyssal-judgment` trong danh mục quái; `resolver.ts::mitigatedOffense` cho giá trị đã tính kết quả trước lá chắn. Các ID tham chiếu trên nằm trong `data/classes.json`; quái/hiệu ứng trạng thái được nêu tên nằm trong `data/monsters.json`, `data/monster-skills.json` và `data/status-effects.json`.
- **Tình huống:** Caster HP thấp chịu đòn nặng trúng có độ lớn sau giảm sát thương vượt15% maxHP cơ bản.
- **Lợi ích tăng thêm:** Hai lần giảm đòn mỗi phòng, mỗi lần30%. Ví dụ H100 và đòn đã xác định20 điểm còn14; đòn thường12 điểm không đủ điều kiện.
- **Khác biệt khi cạnh tranh ô trang bị:** Iron Heel giảm cả hành động của kẻ nhanh theo CD; Bracer chỉ đỡ một đòn đủ lớn và không đòi tốc độ.
- **Kết luận:** GIỮ. Kiểm tra đòn đã xác định tránh dự đoán giả định toàn bộ hành động nhiều đòn; một kích hoạt không giảm tất cả đòn sau.

- **Kết luận sau rà soát:** GIỮ NGUYÊN. Tính phù hợp cụ thể và các giới hạn trên hỗ trợ cơ chế hiện tại; điều này không xác nhận cân bằng số cuối cùng.
- **Rà phạm vi sử dụng:** Không thấy yêu cầu chỉ một class trong điều kiện kích hoạt. Vẫn phải thỏa trạng thái chiến đấu, kẻ địch, tài nguyên và tương thích chỉ số đã nêu; không khẳng định mọi class có giá trị bằng nhau.
- **Rà ngân sách chỉ số:** GIỮ bộ phòng thủ hiện có cho sinh tồn thường giữa các lần bảo vệ có điều kiện. Iron Heel giữ đánh đổi chậm Speed có chủ đích; Guardian Ember cần sống khi nhận thay; bỏ Defense không sửa phụ thuộc nguồn lá chắn chưa chốt của Mirrored. Chỉ số hiện tại: DEF D(5,12).

### soot-stained-lens

**Artifact:** Soot-Stained Lens

- **Mục đích:** Thưởng cho việc giữ caster không bị trạng thái xấu thay vì thứ tự phép cụ thể.
- **Tương thích thực tế/bằng chứng:** Mage `fireball`/`lightning-storm`; Purify/Mass Heal của Acolyte xóa được trạng thái xấu thực tế; Poison Bite của Snake và Web Spit của Spider tạo trạng thái cản trở thực. Các ID tham chiếu trên nằm trong `data/classes.json`; quái/hiệu ứng trạng thái được nêu tên nằm trong `data/monsters.json`, `data/monster-skills.json` và `data/status-effects.json`.
- **Tình huống:** Mage vẫn sạch trạng thái khi Knight nhận thay các đòn đơn mục tiêu và dùng phép thường có trả chi phí.
- **Lợi ích tăng thêm:** Khi phép sẵn sàng, +25% sát thương magic trực tiếp; ví dụ đòn40 thành50. Chỉ số Magic cố định/phần trăm vẫn hữu ích khi kích hoạt tạm bị chặn.
- **Khác biệt khi cạnh tranh ô trang bị:** Scrying Glass mở vào địch đầy HP; Lens phụ thuộc người mang sạch trạng thái và CD2, hỗ trợ kế hoạch bảo vệ caster.
- **Kết luận:** GIỮ. Ở cấp thấp bonus Magic cố định Common khá lớn; cần kiểm tra cân bằng thay vì cho rằng phần trăm là tăng cố định lên mọi thành phần.

- **Kết luận sau rà soát:** GIỮ NGUYÊN. Tính phù hợp cụ thể và các giới hạn trên hỗ trợ cơ chế hiện tại; điều này không xác nhận cân bằng số cuối cùng.
- **Rà phạm vi sử dụng:** Chuyên pháp sư với nhiều class tự nhiên, gồm Mage/Warlock/Jester khi hành động thực tế hợp lệ; không khóa một class.
- **Rà ngân sách chỉ số:** GIỮ Magic làm nền pháp sư tự nhiên cho sát thương/hồi thường giữa các kích hoạt giới hạn. Giá trị hành động thường vẫn tính trong ngân sách; proc theo G cơ bản không tăng từ Magic thêm này. Không xóa các hạn chế phạm vi hiện có. Chỉ số hiện tại: MAG S(6,14).

### stitched-purse

**Artifact:** Stitched Purse

- **Mục đích:** Đổi một ô chiến đấu lấy thêm tiền có thể dùng khi đi đường/mua sắm.
- **Tương thích thực tế/bằng chứng:** `currency.ts::rollCoinDrop`; cân bằng phần thưởng yếu4-6, merchant Common50/Rare70 và vật phẩm tiêu hao runner trong `events/runner.ts`. Các ID tham chiếu trên nằm trong `data/classes.json`; quái/hiệu ứng trạng thái được nêu tên nằm trong `data/monsters.json`, `data/monster-skills.json` và `data/status-effects.json`.
- **Tình huống:** Phòng có một Rat yếu cho4 xu; floor(20%*4)=0 theo đề xuất lúc rà soát, nên không tạo phần thưởng đặc trưng.
- **Lợi ích tăng thêm:** Ở20 xu thêm4; ở4 hiện thêm0. Ví dụ theo giá cửa hàng chỉ là phép tính, không khẳng định tổng xu phòng điển hình.
- **Khác biệt khi cạnh tranh ô trang bị:** Khác đồ combat, món này trả giá trị qua các phòng, giúp mua vật phẩm tiêu hao/chọn relic, nhưng cần tích lũy thấy được với phần thưởng dương thông thường.
- **Kết luận:** SỬA. Giữ20% và1 lần hiệu ứng mỗi phòng, nhưng tối thiểu1 xu thêm khi loot hạ quái combat dương; gộp một lần cho toàn đội. Khắc phục kích hoạt chết ở phần thưởng thấp mà không thêm tiền tệ thứ hai.

- **Kết luận sau rà soát:** ĐÃ SỬA / LÀM RÕ. Phần thưởng xu combat dương nay cho ít nhất1 xu thưởng; giữ20%, một lần hiệu ứng chung cho đội mỗi phòng, không khai thác bán đồ/event.
- **Cơ chế hiện tại:** Sau khi thắng combat, nhận thêm 20% xu từ việc giết trong combat của phòng này.
- **Rà phạm vi sử dụng:** Không thấy yêu cầu chỉ một class trong điều kiện kích hoạt. Vẫn phải thỏa trạng thái chiến đấu, kẻ địch, tài nguyên và tương thích chỉ số đã nêu; không khẳng định mọi class có giá trị bằng nhau.
- **Rà ngân sách chỉ số:** TẠM GIỮ HP. Cơ chế kinh tế có thể chỉ thêm1 coin ở phòng yếu. HP không nằm trong công thức coin, nhưng muốn xóa hợp lý cần bằng chứng giá trị tiền trên hành trình; không giả định món cùng tier không chỉ số đã đáng chọn. Chỉ số hiện tại: HP S(20,12).

### copper-prayer-bead

**Artifact:** Copper Prayer Bead

- **Mục đích:** Giữ sự bình tĩnh của caster khi đuốc còn tốt.
- **Tương thích thực tế/bằng chứng:** `faithFearMultiplier`, `drainFaithOnFirstEntry`, `restPray` trong survival; điều kiện Faith60 so với mức thường35; Prayer của Acolyte và Rally của Knight là phương án chủ động. Các ID tham chiếu trên nằm trong `data/classes.json`; quái/hiệu ứng trạng thái được nêu tên nằm trong `data/monsters.json`, `data/monster-skills.json` và `data/status-effects.json`.
- **Tình huống:** Acolyte hoặc Mage trong lượt chạy đầu có đuốc được duy trì tốt nhận giảm12 Fear đầu lượt mà không tốn hành động chiến đấu.
- **Lợi ích tăng thêm:** Mỗi3 lượt người mang giảm12 điểm khi Faith60+, không tạo thêm Faith. Khi Faith thấp món chỉ cơ chế này không hoạt động; không có chỉ số MP dự phòng.
- **Khác biệt khi cạnh tranh ô trang bị:** Pendant chỉ hoạt động ở Fear cá nhân cao bất kể Faith; Bead dành một ô để ngăn rắc rối khi chuyến thám hiểm vẫn còn hy vọng.
- **Kết luận:** GIỮ. Xem trước yêu cầu Faith. Mặc định35 của bộ kiểm thử cân bằng cố ý không tương thích, không được dùng để kết luận món này không bao giờ hoạt động.

- **Kết luận sau rà soát:** GIỮ NGUYÊN. Tính phù hợp cụ thể và các giới hạn trên hỗ trợ cơ chế hiện tại; điều này không xác nhận cân bằng số cuối cùng.
- **Rà phạm vi sử dụng:** Không thấy yêu cầu chỉ một class trong điều kiện kích hoạt. Vẫn phải thỏa trạng thái chiến đấu, kẻ địch, tài nguyên và tương thích chỉ số đã nêu; không khẳng định mọi class có giá trị bằng nhau.
- **Rà ngân sách chỉ số:** BỎ TOÀN BỘ CHỈ SỐ TĨNH. Giảm Fear lặp lại có điều kiện Faith tạo vai trò; MP tối đa không cấp tài nguyên hoặc mở điều kiện giảm Fear miễn phí đầu lượt. Chỉ số hiện tại: Không có; chỉ cơ chế.

### split-hourglass

**Cơ chế hiện hành:** [Split Hourglass](artifact-rework-1.3.0.vi.md#split-hourglass). Nội dung bên dưới ghi lại quy tắc cũ khi review.

**Artifact:** Split Hourglass

- **Mục đích:** Giúp người đánh chậm hơn thay đổi thứ tự vòng sau trước mục tiêu đã hành động.
- **Tương thích thực tế/bằng chứng:** Knight SPD8 đánh cơ bản/Breach, Paladin SPD5, địch Skeleton8 hoặc Rat12; `combat.ts::turnOrderSortKey` dùng Speed cộng ưu tiên skill riêng. Các ID tham chiếu trên nằm trong `data/classes.json`; quái/hiệu ứng trạng thái được nêu tên nằm trong `data/monsters.json`, `data/monster-skills.json` và `data/status-effects.json`.
- **Tình huống:** Knight hành động sau Rat có thể làm chậm nó cho vòng sau; đồng đội vòng sau vốn thấp hơn một điểm thứ tự hiệu dụng có thể vượt lên.
- **Lợi ích tăng thêm:** Hai lần áp dụng -2 Speed mỗi phòng đến cuối vòng sau; không hồi tố thứ tự hiện tại. Có thể giúp đồng đội chứ không chỉ người mang.
- **Khác biệt khi cạnh tranh ô trang bị:** Featherweight thưởng lợi thế Speed thuần hiện tại; Hourglass cố tạo thay đổi thứ tự về sau, không thêm hành động.
- **Kết luận:** GIỮ. Giải thích ích lợi khi tốc độ gần bằng nhau. Không đảo được Paladin5 với Bat18; không hứa -2 luôn thay đổi thứ tự.

- **Kết luận sau rà soát:** GIỮ NGUYÊN. Tính phù hợp cụ thể và các giới hạn trên hỗ trợ cơ chế hiện tại; điều này không xác nhận cân bằng số cuối cùng.
- **Rà phạm vi sử dụng:** Không thấy yêu cầu chỉ một class trong điều kiện kích hoạt. Vẫn phải thỏa trạng thái chiến đấu, kẻ địch, tài nguyên và tương thích chỉ số đã nêu; không khẳng định mọi class có giá trị bằng nhau.
- **Rà ngân sách chỉ số:** GỌN LẠI. Bỏ SPD+1, giữ nền vật lý nhỏ. SPD người mang cao hơn có thể làm hẹp cửa sổ mục tiêu đã hành động; không đổi debuff SPD địch thật. Chỉ số hiện tại: ATK S(4,10).

### linen-wrist-wrap

**Artifact:** Linen Wrist Wrap

- **Mục đích:** Trả lại một phần nhỏ lượng hồi của healer cho chính healer bị thương.
- **Tương thích thực tế/bằng chứng:** Acolyte Heal/Mass Heal, Plague Doctor Healing Draught, Paladin Lay on Hands trong `data/classes.json`. Các ID tham chiếu trên nằm trong `data/classes.json`; quái/hiệu ứng trạng thái được nêu tên nằm trong `data/monsters.json`, `data/monster-skills.json` và `data/status-effects.json`.
- **Tình huống:** Acolyte bị AoE gây thương hồi cho đồng đội khác bị thương và nhận tự hồi vừa phải trong cùng hành động.
- **Lợi ích tăng thêm:** Ba lần mỗi phòng bằng min(25% lượng hồi thực đủ điều kiện cho đồng đội,5% H). Ví dụ hồi thực40 và H100 cho5 thay vì10.
- **Khác biệt khi cạnh tranh ô trang bị:** Half a Chalice mở rộng hồi HP sang đồng đội khác; Wrap bảo vệ chính caster. Không lấy bớt lần hồi chính hay yêu cầu tự hồi riêng.
- **Kết luận:** GIỮ, nhưng với AoE phải xác định rõ cơ sở là người đầu hay tổng; mặc định mục tiêu đầu đủ điều kiện toàn cục hiện gợi ý người đầu. Không tính từ hồi dư.

- **Kết luận sau rà soát:** GIỮ NGUYÊN. Quy tắc chung về mục tiêu đầu đủ điều kiện chọn người đầu thực sự được hồi trong hành động nhiều mục tiêu; lượng cấp mỗi hành động không nhân theo số thành viên đội.
- **Rà phạm vi sử dụng:** Chuyên vai trò hồi HP: Acolyte, Plague Doctor và Paladin có hồi lặp lại thật; xét riêng mức tận dụng MAG.
- **Rà ngân sách chỉ số:** GIỮ HP. Tự hồi giới hạn5%H mỗi lần, ba lần; nền sống sót vừa phải có ý nghĩa với món healer Common này, không phải hệ số nhân cho trần H cơ bản. Chỉ số hiện tại: HP S(20,12).

### knotted-red-thread

**Cơ chế hiện hành:** [Knotted Red Thread](artifact-rework-1.3.0.vi.md#knotted-red-thread). Nội dung bên dưới ghi lại quy tắc cũ khi review.

**Artifact:** Knotted Red Thread

- **Mục đích:** Ngăn một số hữu hạn trạng thái xấu thù địch trước khi chúng có hiệu lực.
- **Tương thích thực tế/bằng chứng:** Spider `web-spit` gây Webbed; Snake `poison-bite` gây Poisoned; Dark Knight `abyssal-judgment` gây Stunned; dữ liệu skill/trạng thái quái. Các ID tham chiếu trên nằm trong `data/classes.json`; quái/hiệu ứng trạng thái được nêu tên nằm trong `data/monsters.json`, `data/monster-skills.json` và `data/status-effects.json`.
- **Tình huống:** Nhân vật hỗ trợ sống qua đòn Spider nhưng lần gây Webbed bị hủy, tránh hình phạt tốc độ.
- **Lợi ích tăng thêm:** Hai lần hủy chắc chắn mỗi phòng đối với trạng thái lẽ ra đã áp dụng. Không ngăn sát thương đi kèm và có thể tiêu vào Poison trước một lần choáng sau đó.
- **Khác biệt khi cạnh tranh ô trang bị:** Bitter Root xóa trạng thái đã có theo CD; Thread chặn áp dụng và hoạt động không cần hành động của người mang.
- **Kết luận:** GIỮ ở Rare. Không ám chỉ luôn giữ lượt dùng cho trạng thái nguy hiểm nhất; thứ tự hiệu ứng/xác suất thường được xử lý trước.

- **Kết luận sau rà soát:** GIỮ NGUYÊN. Tính phù hợp cụ thể và các giới hạn trên hỗ trợ cơ chế hiện tại; điều này không xác nhận cân bằng số cuối cùng.
- **Rà phạm vi sử dụng:** Không thấy yêu cầu chỉ một class trong điều kiện kích hoạt. Vẫn phải thỏa trạng thái chiến đấu, kẻ địch, tài nguyên và tương thích chỉ số đã nêu; không khẳng định mọi class có giá trị bằng nhau.
- **Rà ngân sách chỉ số:** BỎ TOÀN BỘ CHỈ SỐ TĨNH. Hai lần hủy trạng thái hợp lệ chắc chắn là khả năng bảo vệ; HP dự phòng chung không cần để định hình hoặc mở cơ chế. Chỉ số hiện tại: Không có; chỉ cơ chế.

### iron-heel

**Artifact:** Iron Heel

- **Mục đích:** Giúp tank cố ý chậm chống người đánh nhanh hơn, một hoặc nhiều đòn.
- **Tương thích thực tế/bằng chứng:** Paladin SPD cơ bản5, Knight8; Rat12, Black Bat18, Dire Wolf16 trong `data/monsters.json`; điều chỉnh tốc độ và ưu tiên lượt riêng trong combat. Các ID tham chiếu trên nằm trong `data/classes.json`; quái/hiệu ứng trạng thái được nêu tên nằm trong `data/monsters.json`, `data/monster-skills.json` và `data/status-effects.json`.
- **Tình huống:** Paladin mang SPD-1 đối đầu Bat; điều kiện tốc độ thuần tự nhiên đúng mà không lãng phí lượt.
- **Lợi ích tăng thêm:** Với hành động đánh tới khi sẵn sàng, giảm25% sát thương trực tiếp cả hành động. Ví dụ40 sau giảm sát thương thành30; CD2 hạn chế bao phủ lặp lại.
- **Khác biệt khi cạnh tranh ô trang bị:** Padded Bracer hữu hạn/đơn đòn lớn; Heel giảm toàn hành động theo tốc độ với hình phạt thứ tự thực sự.
- **Kết luận:** GIỮ ở Rare. So Speed thực thuần, không phải khóa ưu tiên lượt +20 của phép buff.

- **Kết luận sau rà soát:** GIỮ NGUYÊN. Tính phù hợp cụ thể và các giới hạn trên hỗ trợ cơ chế hiện tại; điều này không xác nhận cân bằng số cuối cùng.
- **Rà phạm vi sử dụng:** Không thấy yêu cầu chỉ một class trong điều kiện kích hoạt. Vẫn phải thỏa trạng thái chiến đấu, kẻ địch, tài nguyên và tương thích chỉ số đã nêu; không khẳng định mọi class có giá trị bằng nhau.
- **Rà ngân sách chỉ số:** GIỮ bộ phòng thủ hiện có cho sinh tồn thường giữa các lần bảo vệ có điều kiện. Iron Heel giữ đánh đổi chậm Speed có chủ đích; Guardian Ember cần sống khi nhận thay; bỏ Defense không sửa phụ thuộc nguồn lá chắn chưa chốt của Mirrored. Chỉ số hiện tại: DEF D(6,14); SPD -1.

### ancient-sword

**Cơ chế hiện hành:** [Ancient Sword](artifact-rework-1.3.0.vi.md#ancient-sword). Nội dung bên dưới ghi lại quy tắc cũ khi review.

**Artifact:** Ancient Sword

- **Mục đích:** Giúp người tấn công vật lý dồn sát thương sớm vào mục tiêu còn khỏe.
- **Tương thích thực tế/bằng chứng:** Knight Breach, Rogue Knife Throw, Archer Aimed Shot trong classes; Regeneration của Zombie có thể hồi mục tiêu lên trên75%. Các ID tham chiếu trên nằm trong `data/classes.json`; quái/hiệu ứng trạng thái được nêu tên nằm trong `data/monsters.json`, `data/monster-skills.json` và `data/status-effects.json`.
- **Tình huống:** Knight dùng Breach ưu tiên cao trước khi người đánh khác làm guard đã chọn xuống dưới75%.
- **Lợi ích tăng thêm:** Ba bonus25% toàn hành động mỗi phòng vào một mục tiêu đủ điều kiện; Attack vĩnh viễn +S(12,24). Ví dụ sát thương thường80 thành100.
- **Khác biệt khi cạnh tranh ô trang bị:** Scrying Glass đòi đầy HP và magic; Sword cho phép đã mất một phần HP và hỗ trợ hệ số Attack vật lý, nên vẫn dùng được sau sát thương nhỏ.
- **Kết luận:** GIỮ. Ngân sách Rare nằm ở điều kiện mở đầu rộng hơn; không cần bịa hệ thống đặc biệt “ancient” không liên quan.

- **Kết luận sau rà soát:** GIỮ NGUYÊN. Tính phù hợp cụ thể và các giới hạn trên hỗ trợ cơ chế hiện tại; điều này không xác nhận cân bằng số cuối cùng.
- **Rà phạm vi sử dụng:** Vai trò vật lý có nhiều class tấn công tự nhiên; xét bộ Attack, trạng thái mục tiêu và loại hit thật, không yêu cầu một class cụ thể.
- **Rà ngân sách chỉ số:** GIỮ Attack làm nền người đánh vật lý đã định hình. Nó tăng hit thường và khả năng kết liễu thật giữa lợi ích hữu hạn/có điều kiện; không tăng proc được ghi rõ theo A/P cơ bản. Chỉ số hiện tại: ATK S(12,24).

### heart-of-stone

**Cơ chế hiện hành:** [Heart of Stone](artifact-rework-1.3.0.vi.md#heart-of-stone). Nội dung bên dưới ghi lại quy tắc cũ khi review.

**Artifact:** Heart of Stone

- **Mục đích:** Bảo đảm lớp hấp thụ trước đòn khi tank không có lá chắn.
- **Tương thích thực tế/bằng chứng:** Paladin Defiance và Knight Interpose tạo việc bị chọn đánh thực sự; luồng lá chắn dùng chung là hạ tầng mới đề xuất, chưa phải hành vi phát hành. Các ID tham chiếu trên nằm trong `data/classes.json`; quái/hiệu ứng trạng thái được nêu tên nằm trong `data/monsters.json`, `data/monster-skills.json` và `data/status-effects.json`.
- **Tình huống:** Tank không còn lá chắn đối mặt hành động Goblin tiếp theo lẽ ra gây sát thương.
- **Lợi ích tăng thêm:** CD3 cho0.12 H trước hành động; ví dụ H400 nhận48 hấp thụ. Còn1 lá chắn hiện chặn lần cấp mới, là giới hạn cần thấy rõ.
- **Khác biệt khi cạnh tranh ô trang bị:** Charm cho lá chắn hữu hạn sau nguy hiểm; Heart bảo vệ lặp lại trước sát thương, không phụ thuộc HP thấp.
- **Kết luận:** GIỮ. Không nhầm với ngăn chết; hiển thị điều kiện không lá chắn và việc một ít lá chắn sót làm chậm tái kích hoạt.

- **Kết luận sau rà soát:** GIỮ NGUYÊN. Tính phù hợp cụ thể và các giới hạn trên hỗ trợ cơ chế hiện tại; điều này không xác nhận cân bằng số cuối cùng.
- **Rà phạm vi sử dụng:** Không thấy yêu cầu chỉ một class trong điều kiện kích hoạt. Vẫn phải thỏa trạng thái chiến đấu, kẻ địch, tài nguyên và tương thích chỉ số đã nêu; không khẳng định mọi class có giá trị bằng nhau.
- **Rà ngân sách chỉ số:** GIỮ nền độ bền vừa phải hỗ trợ vai trò sinh tồn/bảo vệ giữa lợi ích có điều kiện hoặc hữu hạn. Nó tăng khả năng sống thực, không tăng độ lớn proc theo H/A/P cơ bản. Chỉ số hiện tại: DEF D(10,22).

### eternal-vial

**Artifact:** Eternal Vial

- **Mục đích:** Cung cấp hồi phục khẩn cấp lặp lại sau khi sống qua vết thương nặng.
- **Tương thích thực tế/bằng chứng:** Bất kỳ tuyến đầu nào; Lay on Hands của Paladin cạnh tranh vai trò cứu chủ động; chết ở HP0 trong resolver/combat. Các ID tham chiếu trên nằm trong `data/classes.json`; quái/hiệu ứng trạng thái được nêu tên nằm trong `data/monsters.json`, `data/monster-skills.json` và `data/status-effects.json`.
- **Tình huống:** Knight sống qua đòn Orc nặng ở30% maxHP hiện tại; hồi phục có thể ngăn địch tiếp theo kết liễu.
- **Lợi ích tăng thêm:** CD4 hồi0.15 H; ví dụ H400 hồi60 sau hành động, cộng chỉ số HP. Sát thương ban đầu chí mạng vẫn giết.
- **Khác biệt khi cạnh tranh ô trang bị:** Stone of Endurance hồi cuối lượt với ngưỡng nông hơn/chậm hơn; Vial cứu sau đòn lớn hơn ở <=35%.
- **Kết luận:** GIỮ. Các số đề xuất cần kiểm tra hao mòn; không thể gọi là “bất tử” hay chắc chắn cứu sống.

- **Kết luận sau rà soát:** GIỮ NGUYÊN. Tính phù hợp cụ thể và các giới hạn trên hỗ trợ cơ chế hiện tại; điều này không xác nhận cân bằng số cuối cùng.
- **Rà phạm vi sử dụng:** Không thấy yêu cầu chỉ một class trong điều kiện kích hoạt. Vẫn phải thỏa trạng thái chiến đấu, kẻ địch, tài nguyên và tương thích chỉ số đã nêu; không khẳng định mọi class có giá trị bằng nhau.
- **Rà ngân sách chỉ số:** GIỮ nền độ bền vừa phải hỗ trợ vai trò sinh tồn/bảo vệ giữa lợi ích có điều kiện hoặc hữu hạn. Nó tăng khả năng sống thực, không tăng độ lớn proc theo H/A/P cơ bản. Chỉ số hiện tại: HP S(55,24).

### arcane-core

**Cơ chế hiện hành:** [Arcane Core](artifact-rework-1.3.0.vi.md#arcane-core). Nội dung bên dưới ghi lại quy tắc cũ khi review.

**Artifact:** Arcane Core

- **Mục đích:** Hoàn tài nguyên thực trả cho đòn phép kết liễu thành công.
- **Tương thích thực tế/bằng chứng:** Mage Fire Pillar14 MP, Plague Doctor Toxic Fog12, Warlock Soul Rend13 ở rank1 trong classes. Các ID tham chiếu trên nằm trong `data/classes.json`; quái/hiệu ứng trạng thái được nêu tên nằm trong `data/monsters.json`, `data/monster-skills.json` và `data/status-effects.json`.
- **Tình huống:** Mage dùng Fire Pillar kết liễu địch bị thương trong phòng; lần dùng phép kết liễu vốn hữu ích tài trợ một phần các trận sau.
- **Lợi ích tăng thêm:** Hai lần/phòng hoàn min(70% chi phí thực trả,15% M), áp dụng trần chi phí chung mỗi hành động. Ví dụ phép14 MP và M100 hoàn tối đa9.8 trước làm tròn.
- **Khác biệt khi cạnh tranh ô trang bị:** Small Gem hoàn ít ổn định, không cần giết; Core hồi tài nguyên lớn hữu hạn khi kết liễu, không phải nguồn mana riêng.
- **Kết luận:** GIỮ. Theo định nghĩa vẫn có lợi cho đòn kết liễu vật lý có chi phí; hoặc quảng bá “đòn kết liễu có trả chi phí” thay vì chỉ magic, hoặc chủ động giới hạn điều kiện, không đoán theo tên.

- **Kết luận sau rà soát:** GIỮ NGUYÊN. Tính phù hợp cụ thể và các giới hạn trên hỗ trợ cơ chế hiện tại; điều này không xác nhận cân bằng số cuối cùng.
- **Rà phạm vi sử dụng:** Không thấy yêu cầu chỉ một class trong điều kiện kích hoạt. Vẫn phải thỏa trạng thái chiến đấu, kẻ địch, tài nguyên và tương thích chỉ số đã nêu; không khẳng định mọi class có giá trị bằng nhau.
- **Rà ngân sách chỉ số:** GIỮ MP. MP trả skill sát thương ban đầu và vẫn có ích khi boss đơn không cho hoàn khi kill; hoàn70% hữu hạn không thay thế dung lượng dùng skill trước đó. Chỉ số hiện tại: MP S(25,24).

### thorned-armor

**Artifact:** Thorned Armor

- **Mục đích:** Giúp việc bị đánh thúc đẩy kế hoạch sát thương vật lý của đội.
- **Tương thích thực tế/bằng chứng:** Knight Engage/Interpose và Paladin Defiance tự nhiên chịu đòn; `interception.ts`; chủng loài/giảm sát thương vật lý trong resolver. Các ID tham chiếu trên nằm trong `data/classes.json`; quái/hiệu ứng trạng thái được nêu tên nằm trong `data/monsters.json`, `data/monster-skills.json` và `data/status-effects.json`.
- **Tình huống:** Orc đánh tank, người sống sót tự động phản công chính kẻ tấn công còn sống đó.
- **Lợi ích tăng thêm:** Ba đòn mỗi phòng với thành phần tấn công45% A cơ bản. Ví dụ A100 nghĩa là45 trước Defense/chủng loài mục tiêu, không phải45 sát thương chuẩn.
- **Khác biệt khi cạnh tranh ô trang bị:** Spiked Cloak trả một phần HP thực mất; Thorned tăng theo Attack người mang. Brooch cần trạng thái xấu và gây fire.
- **Kết luận:** GIỮ. Nhãn phù hợp phải ghi tank vật lý vì A thấp của caster không tạo gai có ý nghĩa.

- **Kết luận sau rà soát:** GIỮ NGUYÊN. Tính phù hợp cụ thể và các giới hạn trên hỗ trợ cơ chế hiện tại; điều này không xác nhận cân bằng số cuối cùng.
- **Rà phạm vi sử dụng:** Vai trò vật lý có nhiều class tấn công tự nhiên; xét bộ Attack, trạng thái mục tiêu và loại hit thật, không yêu cầu một class cụ thể.
- **Rà ngân sách chỉ số:** GIỮ nền độ bền vừa phải hỗ trợ vai trò sinh tồn/bảo vệ giữa lợi ích có điều kiện hoặc hữu hạn. Nó tăng khả năng sống thực, không tăng độ lớn proc theo H/A/P cơ bản. Chỉ số hiện tại: DEF D(8,16).

### venomous-dagger-relic

**Cơ chế hiện hành:** [Venomous Dagger (Relic)](artifact-rework-1.3.0.vi.md#venomous-dagger-relic). Nội dung bên dưới ghi lại quy tắc cũ khi review.

**Artifact:** Venomous Dagger (Relic)

- **Mục đích:** Cung cấp Poison cho người gây sát thương trực tiếp mà không cần Rogue/Plague Doctor.
- **Tương thích thực tế/bằng chứng:** Venom Brand của Rogue thưởng khi có Poison; Poison I hiện là4+2.5% maxHP mục tiêu mỗi nhịp; chủng loài trong `data/monster-races.json` khiến Wraithkin và toxic ooze là mục tiêu kém. Các ID tham chiếu trên nằm trong `data/classes.json`; quái/hiệu ứng trạng thái được nêu tên nằm trong `data/monsters.json`, `data/monster-skills.json` và `data/status-effects.json`.
- **Tình huống:** Archer đánh thú bền còn sống đến các nhịp đầu vòng sau, trong khi đội không có người gây Poison khác.
- **Lợi ích tăng thêm:** Ba lần gây trong phòng, kéo dài2 nhịp đầu vòng tương lai. Ví dụ maxHP mục tiêu200 cho9 sát thương thô/nhịp trước phòng thủ trạng thái/kháng.
- **Khác biệt khi cạnh tranh ô trang bị:** Claw gây Bleeding bằng đánh cơ bản; Dagger gây Poison qua mọi hành động trực tiếp thông thường; Serpent Ring lan cơ chế poison đã có.
- **Kết luận:** GIỮ. Không quảng bá sát thương chắc chắn hữu hiệu vào mục tiêu miễn poison hoặc địch chết trước đầu vòng tiếp theo.

- **Kết luận sau rà soát:** GIỮ NGUYÊN. Tính phù hợp cụ thể và các giới hạn trên hỗ trợ cơ chế hiện tại; điều này không xác nhận cân bằng số cuối cùng.
- **Rà phạm vi sử dụng:** Không thấy yêu cầu chỉ một class trong điều kiện kích hoạt. Vẫn phải thỏa trạng thái chiến đấu, kẻ địch, tài nguyên và tương thích chỉ số đã nêu; không khẳng định mọi class có giá trị bằng nhau.
- **Rà ngân sách chỉ số:** BỎ TOÀN BỘ CHỈ SỐ TĨNH. Gán Poison và sát thương trạng thái độc lập với ATK người mang; điều kiện hành động trực tiếp còn cho pháp sư dùng. Chỉ số hiện tại: Không có; chỉ cơ chế.

### vampiric-fang

**Artifact:** Vampiric Fang

- **Mục đích:** Chuyển sát thương thực của người đánh trực tiếp thành tự hồi có giới hạn.
- **Tương thích thực tế/bằng chứng:** Rogue Flurry Assault, Viking Spinning Axe, Archer Volley Shot; tính HP mất do sát thương và sát thương vượt HP trong resolver/combat. Các ID tham chiếu trên nằm trong `data/classes.json`; quái/hiệu ứng trạng thái được nêu tên nằm trong `data/monsters.json`, `data/monster-skills.json` và `data/status-effects.json`.
- **Tình huống:** Archer bị thương dùng Volley vào nhóm; cộng HP thực lấy đi ở các mục tiêu để hồi một lần.
- **Lợi ích tăng thêm:** Ba lần hồi trong phòng bằng min(18% HP thực lấy đi trực tiếp,10% H). Ví dụ lấy200 HP và H400 thì hồi36; loại sát thương vượt HP.
- **Khác biệt khi cạnh tranh ô trang bị:** Bloodthirsty tiêu thời lượng Bleeding tương lai để hồi cố định đầy đủ; Fang không cần DoT và không giảm sát thương tương lai của đồng đội.
- **Kết luận:** GIỮ. Cộng toàn hành động hỗ trợ AoE nhưng chỉ một lần dùng trong phòng, không trả theo từng đòn/mục tiêu.

- **Kết luận sau rà soát:** GIỮ NGUYÊN. Tính phù hợp cụ thể và các giới hạn trên hỗ trợ cơ chế hiện tại; điều này không xác nhận cân bằng số cuối cùng.
- **Rà phạm vi sử dụng:** Không thấy yêu cầu chỉ một class trong điều kiện kích hoạt. Vẫn phải thỏa trạng thái chiến đấu, kẻ địch, tài nguyên và tương thích chỉ số đã nêu; không khẳng định mọi class có giá trị bằng nhau.
- **Rà ngân sách chỉ số:** BỎ TOÀN BỘ CHỈ SỐ TĨNH. Chuyển sát thương thành hồi HP đã tạo vai trò duy trì cho mọi người đánh trực tiếp. Bỏ ATK cộng thêm thay vì ép cơ chế chuyển đổi nghiêng về chỉ số vật lý. Chỉ số hiện tại: Không có; chỉ cơ chế.

### featherweight-boots

**Artifact:** Featherweight Boots

- **Mục đích:** Đổi lợi thế tốc độ thành bùng nổ ngắn, chấp nhận bất lợi liên tục trước địch nhanh hơn.
- **Tương thích thực tế/bằng chứng:** Rogue SPD cơ bản20, Ninja16, Paladin5 so với Slime5, Goblin16, Bat18/20 trong monsters; Speed thuần tách khỏi ưu tiên buff. Các ID tham chiếu trên nằm trong `data/classes.json`; quái/hiệu ứng trạng thái được nêu tên nằm trong `data/monsters.json`, `data/monster-skills.json` và `data/status-effects.json`.
- **Tình huống:** Rogue mang boots SPD22 đánh Goblin16 được bonus26% khi sẵn sàng; Paladin7 gặp Bat18 chịu phạt25%.
- **Lợi ích tăng thêm:** Hai lần lợi ích mỗi phòng bằng20%+chênh SPD; SPD thấp hơn chịu -25% liên tục. Hình phạt vẫn còn sau khi hết lượt lợi ích.
- **Khác biệt khi cạnh tranh ô trang bị:** Runner Cord xây đà từ giết; Boots chọn kèo tức thì. Second-Hand Dial lại thưởng việc đánh địch nhanh hơn.
- **Kết luận:** GIỮ — yêu cầu đã chốt của người dùng. Cảnh báo trước trang bị rõ rằng bất lợi còn sau khi dùng hết cả hai lần; không âm thầm nới đánh đổi đó.

- **Kết luận sau rà soát:** GIỮ NGUYÊN. Tính phù hợp cụ thể và các giới hạn trên hỗ trợ cơ chế hiện tại; điều này không xác nhận cân bằng số cuối cùng.
- **Rà phạm vi sử dụng:** Không thấy yêu cầu chỉ một class trong điều kiện kích hoạt. Vẫn phải thỏa trạng thái chiến đấu, kẻ địch, tài nguyên và tương thích chỉ số đã nêu; không khẳng định mọi class có giá trị bằng nhau.
- **Rà ngân sách chỉ số:** GIỮ đúng SPD+2. Speed trực tiếp mở điều kiện sát thương so bản thân với địch đã chốt và giảm nguy cơ chịu phạt khi chậm hơn. Chỉ số hiện tại: SPD +2.

### quickcharge-rune

**Cơ chế hiện hành:** [Quickcharge Rune](artifact-rework-1.3.0.vi.md#quickcharge-rune). Nội dung bên dưới ghi lại quy tắc cũ khi review.

**Artifact:** Quickcharge Rune

- **Mục đích:** Tăng khả năng dùng lại skill debuff thực sự thành công.
- **Tương thích thực tế/bằng chứng:** Knight Breach CD3, Mage Frost Lance CD3, Plague Doctor Blinding Vial CD2, Ninja Throwing Knives CD2; Hex của Warlock không có hồi chiêu skill nên không đủ điều kiện. Các ID tham chiếu trên nằm trong `data/classes.json`; quái/hiệu ứng trạng thái được nêu tên nằm trong `data/monsters.json`, `data/monster-skills.json` và `data/status-effects.json`.
- **Tình huống:** Plague Doctor gây Blinded bằng Blinding Vial lên Orc và dùng lại khống chế đó sớm hơn.
- **Lợi ích tăng thêm:** Artifact CD2 chỉ giảm1 hồi chiêu đang chạy của skill gây trạng thái; Blinding Vial2 thành1 trước cuối vòng, rồi0 ở pha chọn lệnh tiếp theo, tiết kiệm một vòng dùng thực. Skill đã được giảm còn CD hiệu dụng1 vốn tự về0 cuối vòng, không được tiêu kích hoạt.
- **Khác biệt khi cạnh tranh ô trang bị:** Executioner's Whetstone thưởng giết bằng skill kết liễu; Rune thưởng debuff trúng có ý nghĩa, không cần giết.
- **Kết luận:** GIỮ. UI phải nêu skill thực đủ điều kiện, loại Hex/Fireball không có CD dù gây được debuff. Artifact không biến xác suất gây debuff của class thành chắc chắn.

- **Kết luận sau rà soát:** ĐÃ SỬA / LÀM RÕ. Việc giảm phải giúp chọn skill hợp lệ sớm hơn; không tiêu CD cho thay đổi số1→0 vốn sẽ tự hết ở cuối vòng đấu.
- **Cơ chế hiện tại:** Sau khi người mang gây thành công trạng thái có hại qua skill có trả chi phí không phải ultimate, giảm 1 hồi chiêu còn lại của skill đó.
- **Rà phạm vi sử dụng:** Không thấy yêu cầu chỉ một class trong điều kiện kích hoạt. Vẫn phải thỏa trạng thái chiến đấu, kẻ địch, tài nguyên và tương thích chỉ số đã nêu; không khẳng định mọi class có giá trị bằng nhau.
- **Rà ngân sách chỉ số:** BỎ TOÀN BỘ CHỈ SỐ TĨNH. Hồi chiêu có ý nghĩa là lợi ích nhịp độ; MP thường trực là lợi ích tài nguyên riêng, không phải điều kiện cần để giảm CD. Chỉ số hiện tại: Không có; chỉ cơ chế.

### blackened-locket

**Artifact:** Blackened Locket

- **Mục đích:** Hỗ trợ build bùng nổ vật lý HP thấp có chủ ý, với đánh đổi maxHP thật.
- **Tương thích thực tế/bằng chứng:** Nội tại Bloodrage và Desperate Cleave của Viking ưu tiên HP thấp; `data/classes.json` có ngưỡng nội tại50; Fear thường tăng mạnh hơn khi HP dưới60% trong survival. Các ID tham chiếu trên nằm trong `data/classes.json`; quái/hiệu ứng trạng thái được nêu tên nằm trong `data/monsters.json`, `data/monster-skills.json` và `data/status-effects.json`.
- **Tình huống:** Viking vốn cố ý đang bị thương dùng Desperate Cleave ở <=40%, thay vì caster tự hại chỉ để kích đồ.
- **Lợi ích tăng thêm:** Ba bonus +40% toàn hành động mỗi phòng; ATK S(14,28) đánh đổi -HP S(30,15). Không phải sát thương miễn phí vì lượt chạy dễ kết thúc vĩnh viễn hơn.
- **Khác biệt khi cạnh tranh ô trang bị:** Borrowed Breath trả HP khi dùng phép; Locket hy sinh dự trữ tối đa và đòi trạng thái đã bị thương.
- **Kết luận:** GIỮ. Đánh dấu nguy hiểm cho caster mỏng và ngưỡng theo maxHP hiện tại. Không gộp chi phí HP thành sát thương thù địch cho kích hoạt Artifact khác.

- **Kết luận sau rà soát:** GIỮ NGUYÊN. Tính phù hợp cụ thể và các giới hạn trên hỗ trợ cơ chế hiện tại; điều này không xác nhận cân bằng số cuối cùng.
- **Rà phạm vi sử dụng:** Không thấy yêu cầu chỉ một class trong điều kiện kích hoạt. Vẫn phải thỏa trạng thái chiến đấu, kẻ địch, tài nguyên và tương thích chỉ số đã nêu; không khẳng định mọi class có giá trị bằng nhau.
- **Rà ngân sách chỉ số:** GIỮ bộ lời nguyền đã khai báo. Dự trữ/tấn công hoặc phòng thủ dương cùng hình phạt rõ ràng là một đánh đổi; không xóa hình phạt hoặc âm thầm bỏ bù trừ trong lượt dọn chỉ số này. Chỉ số hiện tại: HP -S(30,15); ATK S(14,28).

### shackle-of-hunger

**Cơ chế hiện hành:** [Shackle of Hunger](artifact-rework-1.3.0.vi.md#shackle-of-hunger). Nội dung bên dưới ghi lại quy tắc cũ khi review.

**Artifact:** Shackle of Hunger

- **Mục đích:** Tạo build thay thế có chủ ý cho người đánh ít MP, thiên đánh cơ bản.
- **Tương thích thực tế/bằng chứng:** Đòn kiếm cơ bản Knight, Stab của Rogue, Quick Shot của Archer vẫn miễn phí; skill có chi phí của các class bị yếu theo hình phạt đã nêu. Các ID tham chiếu trên nằm trong `data/classes.json`; quái/hiệu ứng trạng thái được nêu tên nằm trong `data/monsters.json`, `data/monster-skills.json` và `data/status-effects.json`.
- **Tình huống:** Rogue giữ MP qua phòng thường và dùng Stab cường hóa sẵn sàng thay Knife Throw.
- **Lợi ích tăng thêm:** CD2 bonus đánh cơ bản +50%, ATK S(12,24) vĩnh viễn, nhưng mọi sát thương có trả chi phí -15% và bị phạt Defense. Ví dụ đánh cơ bản thường40 thành60 trước trần.
- **Khác biệt khi cạnh tranh ô trang bị:** Ring of Focus dùng đánh cơ bản để hồi tài nguyên; Shackle hướng nhân vật sang sát thương đánh cơ bản với chi phí cơ hội skill có trả phí.
- **Kết luận:** GIỮ. Xóa câu lạc “refunds no MP”; không có hoàn MP không phải hiệu ứng. Đây là chuyên môn hóa rõ ràng, không phải kích hoạt chung vô ý.

- **Kết luận sau rà soát:** ĐÃ SỬA / LÀM RÕ. Xóa câu không hoàn MP dư thừa; giữ rõ lợi ích đánh cơ bản và hình phạt sát thương có trả chi phí.
- **Cơ chế hiện tại:** Đòn đánh cơ bản được +50% sát thương trực tiếp, nhưng skill gây sát thương có trả chi phí luôn gây -15% sát thương trực tiếp.
- **Rà phạm vi sử dụng:** Không thấy yêu cầu chỉ một class trong điều kiện kích hoạt. Vẫn phải thỏa trạng thái chiến đấu, kẻ địch, tài nguyên và tương thích chỉ số đã nêu; không khẳng định mọi class có giá trị bằng nhau.
- **Rà ngân sách chỉ số:** GIỮ bộ lời nguyền đã khai báo. Dự trữ/tấn công hoặc phòng thủ dương cùng hình phạt rõ ràng là một đánh đổi; không xóa hình phạt hoặc âm thầm bỏ bù trừ trong lượt dọn chỉ số này. Chỉ số hiện tại: DEF -D(8,15); ATK S(12,24).

### unstable-core

**Cơ chế hiện hành:** [Unstable Core](artifact-rework-1.3.0.vi.md#unstable-core). Nội dung bên dưới ghi lại quy tắc cũ khi review.

**Artifact:** Unstable Core

- **Mục đích:** Cho caster chi MP nhiều hơn để bùng nổ lớn hơn, đồng thời hút thêm đòn đánh.
- **Tương thích thực tế/bằng chứng:** Mage Fire Pillar/Lightning Storm, Warlock Withering Curse; chọn mục tiêu theo trọng số đọc aggro trong AI quái, nên aggro+25 là rủi ro thực. Các ID tham chiếu trên nằm trong `data/classes.json`; quái/hiệu ứng trạng thái được nêu tên nằm trong `data/monsters.json`, `data/monster-skills.json` và `data/status-effects.json`.
- **Tình huống:** Mage kết thúc nhóm nguy hiểm sớm hơn bằng phép cường hóa sẵn sàng, nhưng trở thành mục tiêu hấp dẫn hơn khi mang lõi bất ổn.
- **Lợi ích tăng thêm:** CD3 +40% sát thương trực tiếp với phụ phí MP +20%; phép14 MP dự kiến thành17 sau làm tròn lên trước điều chỉnh khác. Gói MP vĩnh viễn tăng dự trữ; rủi ro aggro vẫn có mỗi vòng.
- **Khác biệt khi cạnh tranh ô trang bị:** Famine hạn chế hồi tài nguyên để tăng hiệu suất; Core chi thêm tài nguyên lấy bùng nổ. Không có hành động đệm tiên quyết.
- **Kết luận:** GIỮ. UI phải xem trước phụ phí trước xếp lệnh và hệ quả aggro liên tục; không khẳng định thêm MP khiến món này luôn tốt hơn.

- **Kết luận sau rà soát:** GIỮ NGUYÊN. Tính phù hợp cụ thể và các giới hạn trên hỗ trợ cơ chế hiện tại; điều này không xác nhận cân bằng số cuối cùng.
- **Rà phạm vi sử dụng:** Không thấy yêu cầu chỉ một class trong điều kiện kích hoạt. Vẫn phải thỏa trạng thái chiến đấu, kẻ địch, tài nguyên và tương thích chỉ số đã nêu; không khẳng định mọi class có giá trị bằng nhau.
- **Rà ngân sách chỉ số:** GIỮ bộ lời nguyền đã khai báo. Dự trữ/tấn công hoặc phòng thủ dương cùng hình phạt rõ ràng là một đánh đổi; không xóa hình phạt hoặc âm thầm bỏ bù trừ trong lượt dọn chỉ số này. Chỉ số hiện tại: MP S(30,30); aggro +25.

### heavy-guilt

**Cơ chế hiện hành:** [Heavy Guilt](artifact-rework-1.3.0.vi.md#heavy-guilt). Nội dung bên dưới ghi lại quy tắc cũ khi review.

**Artifact:** Heavy Guilt

- **Mục đích:** Gánh hình phạt ngưỡng Fear sắp tới của nhân vật khác bằng cách tự mang gánh nặng tinh thần.
- **Tương thích thực tế/bằng chứng:** Ngưỡng Fear40/70/100 trong balance; adjustFear/kháng nhờ Faith trong survival; Paladin bỏ qua hiệu ứng Fear nhưng vẫn tích số Fear có trần. Các ID tham chiếu trên nằm trong `data/classes.json`; quái/hiệu ứng trạng thái được nêu tên nằm trong `data/monsters.json`, `data/monster-skills.json` và `data/status-effects.json`.
- **Tình huống:** Đồng đội ở68 sắp nhận6 Fear thù địch sau kháng; người mang20 có thể nhận4.1 để đồng đội còn69.9 và người mang24.1.
- **Lợi ích tăng thêm:** Hiệu ứng hồi giống Fang hiện tại bị trùng. Lượng chuyển đề xuất là mức tăng sau kháng cần lấy đi để kết thúc thấp hơn ngưỡng tiếp theo0.1, <=10 và <=100-wearerFear, bảo toàn điểm một chữ số thập phân và không kiểm tra kháng lần hai.
- **Khác biệt khi cạnh tranh ô trang bị:** Vampiric Fang/Guilt cũ đều hồi phần trăm sát thương trực tiếp với cùng trần/số lần trong phòng; chuyển Fear lại bảo vệ độ chính xác/sát thương/độ tin cậy hành động của đồng đội khác và là cơ chế riêng trong danh mục.
- **Kết luận:** SỬA. Thay hút máu bằng chuyển Fear thù địch ngăn vượt ngưỡng do agent chính chỉ định, R3, giữ lời nguyền DEF/gói HP. Nếu chuyển đủ lượng cần thiết vẫn không ngăn đổi ngưỡng thì bỏ qua. Tính trước giới hạn0..100 của người nhận; ở Fear100 không có ngưỡng tiếp. Paladin là người gánh có sức chứa hữu hạn có chủ ý, không xóa vô hạn.

- **Kết luận sau rà soát:** ĐÃ SỬA / LÀM RÕ. Thay hút máu giống Fang bằng chuyển Fear nguyên tử bảo toàn tổng, thực sự ngăn đồng đội vượt ngưỡng Fear kế tiếp; giữ R3 và gánh nặng Defense của lời nguyền.
- **Cơ chế hiện tại:** Khi lượng Fear tăng thù địch thông thường sắp đưa thành viên khác còn sống lên ngưỡng Fear cao hơn, chuyển vừa đủ phần Fear tăng đó sang người mang để đồng đội ở thấp hơn ngưỡng tiếp theo 0.1, với điều kiện lượng chuyển tối đa 10 Fear và người mang còn sức chứa để nhận.
- **Rà phạm vi sử dụng:** Không thấy yêu cầu chỉ một class trong điều kiện kích hoạt. Vẫn phải thỏa trạng thái chiến đấu, kẻ địch, tài nguyên và tương thích chỉ số đã nêu; không khẳng định mọi class có giá trị bằng nhau.
- **Rà ngân sách chỉ số:** GIỮ bộ lời nguyền đã khai báo. Dự trữ/tấn công hoặc phòng thủ dương cùng hình phạt rõ ràng là một đánh đổi; không xóa hình phạt hoặc âm thầm bỏ bù trừ trong lượt dọn chỉ số này. Chỉ số hiện tại: DEF -D(8,15); HP S(30,12).

### worn-wedding-band

**Cơ chế hiện hành:** [Worn Wedding Band](artifact-rework-1.3.0.vi.md#worn-wedding-band). Nội dung bên dưới ghi lại quy tắc cũ khi review.

**Artifact:** Worn Wedding Band

- **Mục đích:** Can thiệp bảo vệ khi một thành viên khác trong đội bị thương nặng.
- **Tương thích thực tế/bằng chứng:** Bất kỳ nhân vật còn sống nào cũng có thể mang; Knight bảo vệ Mage và Acolyte hồi HP cho người khác đều là vai trò thực tế trong đội; AI quái có thể chọn mục tiêu bị thương. Các ID tham chiếu ở trên nằm trong `data/classes.json`; kẻ địch/hiệu ứng trạng thái được nêu tên nằm trong `data/monsters.json`, `data/monster-skills.json` và `data/status-effects.json`.
- **Tình huống:** Một Mage không được che chắn sống sót sau đòn của Bat, còn 30% maxHP; người mang khác còn sống bổ sung lớp đệm mà không tốn hành động hồi HP.
- **Lợi ích tăng thêm:** CD3 tạo lá chắn bằng 0.15 HP cơ bản của người nhận; ví dụ đồng đội có baseHP100 nhận 15. Không thể đảo ngược đòn chí mạng ban đầu.
- **Khác biệt khi cạnh tranh ô trang bị:** Oathkeeper tạo lá chắn cho người mang có aggro cao khi đồng đội bị thương; Wedding Band bảo vệ chính đồng đội bị thương và không yêu cầu aggro.
- **Kết luận:** GIỮ. Tên gọi phù hợp chặt chẽ với cốt truyện và không chiếm thêm hành động. Phải ghi rõ đồng đội “khác” và thời điểm sau khi sống sót.

- **Kết luận sau rà soát:** GIỮ NGUYÊN. Độ phù hợp cụ thể và giới hạn ở trên hỗ trợ cơ chế hiện tại; điều này chưa xác lập cân bằng thông số cuối cùng.
- **Rà phạm vi sử dụng:** Không thấy yêu cầu chỉ một class trong điều kiện kích hoạt. Vẫn phải thỏa trạng thái chiến đấu, kẻ địch, tài nguyên và tương thích chỉ số đã nêu; không khẳng định mọi class có giá trị bằng nhau.
- **Rà ngân sách chỉ số:** BỎ TOÀN BỘ CHỈ SỐ TĨNH. Lá chắn cứu nguy lặp lại bảo vệ đồng đội khác và theo HP cơ bản của họ; HP thêm của người mang không liên quan giá trị đó. Chỉ số hiện tại: Không có; chỉ cơ chế.

### childs-whittled-horse

**Artifact:** Child's Whittled Horse

- **Mục đích:** Cung cấp sự an ủi và ổn định có giới hạn sau khi một nhân vật không phải Paladin thực sự mất kiểm soát.
- **Tương thích thực tế/bằng chứng:** Trong cấu hình cân bằng chiến đấu, Fear Broken là 100 và xác suất mất kiểm soát là 25%; `retribution.ignoresFearEffects` của Paladin ngăn tình huống này; các lần kiểm tra Fear nằm trong `resolver.ts`. Các ID tham chiếu ở trên nằm trong `data/classes.json`; kẻ địch/hiệu ứng trạng thái được nêu tên nằm trong `data/monsters.json`, `data/monster-skills.json` và `data/status-effects.json`.
- **Tình huống:** Mage có 100 Fear mất lượt trong trận guard dài; kỷ vật giảm 18 Fear và thêm lá chắn bằng 8% H để chống sát thương tiếp theo.
- **Lợi ích tăng thêm:** Một lần kích hoạt có thể giảm từ 100 xuống 82, vẫn ở Panicked nhưng tránh lần kiểm tra Broken tiếp theo cho đến khi Fear tăng trở lại; 2 lần/phòng.
- **Khác biệt khi cạnh tranh ô trang bị:** Sleepless Watch ngăn mất lượt; Horse phản ứng sau đó. Không được mô tả là khôi phục hành động tức thì hay giải stun.
- **Kết luận:** GIỮ. Đây là kỷ vật có điều kiện rõ ràng. Không khuyến nghị cho Paladin hoặc ngụ ý rằng không có chi phí chờ đợi.

- **Kết luận sau rà soát:** ĐÃ SỬA / LÀM RÕ. Nêu rõ miễn nhiễm tác động Fear của Paladin ngăn điều kiện mất lượt thực sự; chỉ có Defense không đủ để khẳng định phù hợp với cơ chế đặc trưng.
- **Cơ chế hiện tại:** Sau khi người mang mất một hành động theo lịch do Fear, giảm 18 Fear và tạo lá chắn cho người mang bằng 8% H.
- **Rà phạm vi sử dụng:** Không thấy yêu cầu chỉ một class trong điều kiện kích hoạt. Vẫn phải thỏa trạng thái chiến đấu, kẻ địch, tài nguyên và tương thích chỉ số đã nêu; không khẳng định mọi class có giá trị bằng nhau.
- **Rà ngân sách chỉ số:** GIỮ nền độ bền vừa phải hỗ trợ vai trò sinh tồn/bảo vệ giữa lợi ích có điều kiện hoặc hữu hạn. Nó tăng khả năng sống thực, không tăng độ lớn proc theo H/A/P cơ bản. Chỉ số hiện tại: DEF D(8,15).

### half-a-chalice

**Artifact:** Half a Chalice

- **Mục đích:** Dùng một lần hồi HP thực sự để phục hồi cho đồng đội bị thương thứ hai mà không cần hành động thứ hai.
- **Tương thích thực tế/bằng chứng:** Các class có Heal/Mass Heal của Acolyte, Lay on Hands/Vigil của Paladin, Healing Draught/Total Plague của Plague Doctor; hồi HP thực tế bị giới hạn bởi lượng HP thiếu trong resolver. Các ID tham chiếu ở trên nằm trong `data/classes.json`; kẻ địch/hiệu ứng trạng thái được nêu tên nằm trong `data/monsters.json`, `data/monster-skills.json` và `data/status-effects.json`.
- **Tình huống:** Acolyte hồi HP cho Knight khi Rogue cũng đang bị thương; phần hồi bổ sung nhỏ hơn đến đồng đội khác hợp lệ có HP thấp nhất.
- **Lợi ích tăng thêm:** Quy tắc người dùng: 35% lượng hồi thường thực nhận, không tính chí mạng; hồi cả đội dùng trung bình của tất cả thành viên còn sống được nhắm tới, kể cả người không nhận hồi phục. Ví dụ hồi thường 100/chí mạng 150 cho 35; hoặc cả đội 0/40/80/120 cho 21.
- **Khác biệt khi cạnh tranh ô trang bị:** Linen Wrap trả HP cho người thi triển; Tethered Needle tạo lá chắn trên người được hồi ban đầu; Chalice hồi cho đồng đội khác.
- **Kết luận:** GIỮ — theo yêu cầu cố định của người dùng. Giữ một lần/hành động và loại bản thân khỏi mục tiêu phụ, dù trung bình cả đội có thể tính bản thân. Không có lợi ích đặc trưng nếu không còn đồng đội khác bị thương hợp lệ.

- **Kết luận sau rà soát:** GIỮ NGUYÊN. Độ phù hợp cụ thể và giới hạn ở trên hỗ trợ cơ chế hiện tại; điều này chưa xác lập cân bằng thông số cuối cùng.
- **Rà phạm vi sử dụng:** Chuyên vai trò hồi HP: Acolyte, Plague Doctor và Paladin có hồi lặp lại thật; xét riêng mức tận dụng MAG.
- **Rà ngân sách chỉ số:** BỎ TOÀN BỘ CHỈ SỐ TĨNH. Chuyển35% hồi HP hiệu quả không chí mạng đã là lựa chọn healer hoàn chỉnh. HP người mang không tăng lượng chuyển hoặc chọn người nhận. Chỉ số hiện tại: Không có; chỉ cơ chế.

### resonant-tuning-fork

**Artifact:** Resonant Tuning Fork

- **Mục đích:** Biến hành động phép diện rộng thành công thành cơ hội gây sát thương phép tiếp theo có thể dự đoán.
- **Tương thích thực tế/bằng chứng:** Fire Pillar/Lightning Storm của Mage và Toxic Fog/Volatile Flask của Plague Doctor thực sự là phép AoE tốn MP; cũng có Fireball để chính người thi triển nối tiếp. Các ID tham chiếu ở trên nằm trong `data/classes.json`; kẻ địch/hiệu ứng trạng thái được nêu tên nằm trong `data/monsters.json`, `data/monster-skills.json` và `data/status-effects.json`.
- **Tình huống:** Mage gây sát thương lên hai Slime bằng Fire Pillar, sau đó Fireball tiếp theo của chính Mage có thể tiêu dấu ấn trên mục tiêu sống sót; không cần người dùng phép thứ hai.
- **Lợi ích tăng thêm:** Mỗi dấu ấn tăng +25% sát thương cho một hành động phép thông thường sau đó lên kẻ địch ấy; không thêm lần gieo xác suất, CD2, loại hành động tạo dấu ấn.
- **Khác biệt khi cạnh tranh ô trang bị:** Stormglass thêm ngay một đòn sét; Fork chuẩn bị cho hành động chỉ dùng phép về sau, không phải giảm Defense chung hay bắt buộc xoay vòng đánh thường.
- **Kết luận:** GIỮ. Đội hình phải thực sự có ít nhất một skill phép diện rộng và phải hiển thị ràng buộc này; nhiều hit cùng hành động gốc và DoT không thể lập tức tiêu dấu ấn.

- **Kết luận sau rà soát:** GIỮ NGUYÊN. Độ phù hợp cụ thể và giới hạn ở trên hỗ trợ cơ chế hiện tại; điều này chưa xác lập cân bằng thông số cuối cùng.
- **Rà phạm vi sử dụng:** Chuyên pháp sư với nhiều class tự nhiên, gồm Mage/Warlock/Jester khi hành động thực tế hợp lệ; không khóa một class.
- **Rà ngân sách chỉ số:** BỎ TOÀN BỘ CHỈ SỐ TĨNH. Dấu nối đòn phép cho đội định hình hỗ trợ. MAG cá nhân thêm phần thưởng pháp sư chung thứ hai, không cần cho dấu. Chỉ số hiện tại: Không có; chỉ cơ chế.

### bitter-root-charm

**Artifact:** Bitter Root Charm

- **Mục đích:** Cho nhân vật giải một trạng thái bất lợi đang có mà không dùng hành động chiến đấu.
- **Tương thích thực tế/bằng chứng:** Skill quái có Webbed của Spider, Poisoned của Snake, Weakened của Orc Brute, Stunned của Dark Knight; resolver xử lý xóa trạng thái và kiểm tra mất lượt thông thường. Các ID tham chiếu ở trên nằm trong `data/classes.json`; kẻ địch/hiệu ứng trạng thái được nêu tên nằm trong `data/monsters.json`, `data/monster-skills.json` và `data/status-effects.json`.
- **Tình huống:** Nhân vật hỗ trợ đang stun đến đầu lượt theo lịch; thảo dược có thể xóa trạng thái bất lợi lâu nhất trước khi nhân vật thử hành động bình thường.
- **Lợi ích tăng thêm:** CD3 xóa một trạng thái bất lợi lâu nhất và hồi 0.06 H; ví dụ H100 cho 6. Có thể giải Poison cũ thay vì stun mới hơn.
- **Khác biệt khi cạnh tranh ô trang bị:** Thread chặn áp dụng hai lần/phòng; Root đợi đến đầu lượt và có thể lặp lại. Độ tin cậy phụ thuộc thứ tự trạng thái thực tế, không phải tự chọn trạng thái tối ưu để giải.
- **Kết luận:** GIỮ. Hiển thị rõ cách chọn trạng thái lâu nhất và giữ nguyên các trạng thái đặc biệt vốn không thể xóa; nếu không, cam kết chắc chắn cứu khỏi stun sẽ sai.

- **Kết luận sau rà soát:** GIỮ NGUYÊN. Độ phù hợp cụ thể và giới hạn ở trên hỗ trợ cơ chế hiện tại; điều này chưa xác lập cân bằng thông số cuối cùng.
- **Rà phạm vi sử dụng:** Không thấy yêu cầu chỉ một class trong điều kiện kích hoạt. Vẫn phải thỏa trạng thái chiến đấu, kẻ địch, tài nguyên và tương thích chỉ số đã nêu; không khẳng định mọi class có giá trị bằng nhau.
- **Rà ngân sách chỉ số:** BỎ TOÀN BỘ CHỈ SỐ TĨNH. Xóa trạng thái có hại thực lặp lại kèm hồi6%H đã tự hoạt động. Lượng hồi vẫn theo H cơ bản dù không cộng HP tối đa. Chỉ số hiện tại: Không có; chỉ cơ chế.

### hunters-tally-stick

**Artifact:** Hunter's Tally Stick

- **Mục đích:** Tăng khả năng xuyên giáp kết liễu đối thủ bền bỉ đã bị thương.
- **Tương thích thực tế/bằng chứng:** Piercing Arrow của Archer và Backstab/Flurry của Rogue, kiếm của Knight; công thức giảm sát thương vật lý trong resolver; có thật các kẻ địch Beetle/Golem/guard có giáp. Các ID tham chiếu ở trên nằm trong `data/classes.json`; kẻ địch/hiệu ứng trạng thái được nêu tên nằm trong `data/monsters.json`, `data/monster-skills.json` và `data/status-effects.json`.
- **Tình huống:** Archer tấn công guard có giáp còn 30% HP; bỏ qua Defense được cộng/kết hợp theo quy tắc chung thay vì đơn giản tăng sát thương.
- **Lợi ích tăng thêm:** Ba hành động trong phòng bỏ qua 30% Defense của một mục tiêu ít HP. Ví dụ sức tấn công 100/DEF40: F(100,28)-F(100,40) thêm khoảng 10.0 trước các hệ số khác.
- **Khác biệt khi cạnh tranh ô trang bị:** Ancient Sword gây áp lực lên mục tiêu khỏe; Tally tập trung vào giai đoạn cuối trận trước đối thủ có giáp. Không tăng sát thương lên một con Rat vốn có Defense bằng không.
- **Kết luận:** GIỮ. Cần quy tắc kết hợp trong dữ liệu với 50% bỏ qua sẵn có của Piercing Arrow để hai nguồn không vô tình tạo Defense âm không hợp lệ.

- **Kết luận sau rà soát:** ĐÃ SỬA / LÀM RÕ. Cộng 30 điểm phần trăm vào mức bỏ qua Defense của skill đã phân giải, giới hạn 0–100%, và đặt sàn Defense thông thường còn lại ở không; shell/miễn nhiễm vẫn được bảo vệ.
- **Cơ chế hiện tại:** Hành động trực tiếp lên mục tiêu có HP bằng hoặc dưới 35% bỏ qua 30% Defense của mục tiêu.
- **Rà phạm vi sử dụng:** Không thấy yêu cầu chỉ một class trong điều kiện kích hoạt. Vẫn phải thỏa trạng thái chiến đấu, kẻ địch, tài nguyên và tương thích chỉ số đã nêu; không khẳng định mọi class có giá trị bằng nhau.
- **Rà ngân sách chỉ số:** GIỮ Attack làm nền người đánh vật lý đã định hình. Nó tăng hit thường và khả năng kết liễu thật giữa lợi ích hữu hạn/có điều kiện; không tăng proc được ghi rõ theo A/P cơ bản. Chỉ số hiện tại: ATK S(10,18).

### grave-salt-vial

**Artifact:** Grave Salt Vial

- **Mục đích:** Thanh tẩy lớp phòng thủ thông thường đã biết của kẻ địch, không bắt thực hiện điều kiện Poison gượng ép.
- **Tương thích thực tế/bằng chứng:** `settle-into-stone` của Gargoyle và `guard-stance` của Skeleton Warrior áp dụng guard; guard-position của Zombie Knight dùng guard-ii; spec hiện tại ghi chính xác các ID cho phép. Các ID tham chiếu ở trên nằm trong `data/classes.json`; kẻ địch/hiệu ứng trạng thái được nêu tên nằm trong `data/monsters.json`, `data/monster-skills.json` và `data/status-effects.json`.
- **Tình huống:** Nhân vật tấn công thông thường đánh Gargoyle đang có Guard và xóa Guard cho đồng đội đánh sau, trong khi buff giai đoạn boss được bảo vệ vẫn còn.
- **Lợi ích tăng thêm:** CD2 xóa một buff thực sự tồn tại, thuộc danh sách cho phép và không được bảo vệ; giá trị tức thời là các đòn sau gặp Defense thấp hơn, không tăng ngược sát thương đòn đã kích hoạt.
- **Khác biệt khi cạnh tranh ô trang bị:** Quickcharge tăng tốc skill debuff của chính người dùng; Salt xóa lợi thế kẻ địch. Không phải xóa rộng cơ chế boss hay vật phẩm áp Poison.
- **Kết luận:** GIỮ — yêu cầu danh sách cho phép/trạng thái được bảo vệ đã được người dùng chốt. Triển khai phải bổ sung metadata bảo vệ thực sự trên từng thực thể trạng thái, không giả định mọi buff Elite đều xóa được.

- **Kết luận sau rà soát:** GIỮ NGUYÊN. Độ phù hợp cụ thể và giới hạn ở trên hỗ trợ cơ chế hiện tại; điều này chưa xác lập cân bằng thông số cuối cùng.
- **Rà phạm vi sử dụng:** Không thấy yêu cầu chỉ một class trong điều kiện kích hoạt. Vẫn phải thỏa trạng thái chiến đấu, kẻ địch, tài nguyên và tương thích chỉ số đã nêu; không khẳng định mọi class có giá trị bằng nhau.
- **Rà ngân sách chỉ số:** BỎ TOÀN BỘ CHỈ SỐ TĨNH. Xóa buff theo danh sách hoạt động qua mọi người đánh trực tiếp thường. MAG không cải thiện tẩy buff và làm bộ hiệu ứng nghiêng không cần thiết về pháp sư. Chỉ số hiện tại: Không có; chỉ cơ chế.

### executioners-whetstone

**Cơ chế hiện hành:** [Executioner's Whetstone](artifact-rework-1.3.0.vi.md#executioners-whetstone). Nội dung bên dưới ghi lại quy tắc cũ khi review.

**Artifact:** Executioner's Whetstone

- **Mục đích:** Tái sử dụng sớm hơn skill vừa kết liễu để thực hiện lần kết liễu tiếp theo.
- **Tương thích thực tế/bằng chứng:** Volley của Archer CD2, Throwing Knives của Ninja CD2, Fire Pillar của Mage CD2; Backstab của Rogue CD1 có thể giảm về mặt số học nhưng thường không tạo lợi thế nhịp hành động; Fireball/Knife Throw không có CD nên không hợp lệ. Các ID tham chiếu ở trên nằm trong `data/classes.json`; kẻ địch/hiệu ứng trạng thái được nêu tên nằm trong `data/monsters.json`, `data/monster-skills.json` và `data/status-effects.json`.
- **Tình huống:** Volley của Archer giết một Goblin trong nhóm; chính Volley ấy giảm CD từ 2 về 0, thay vì giảm một skill không liên quan.
- **Lợi ích tăng thêm:** Một lần kích hoạt Artifact CD2 giảm CD đang còn của skill kết liễu đi 2, sàn 0; nhiều lần giết trong một hành động vẫn chỉ có một lợi ích.
- **Khác biệt khi cạnh tranh ô trang bị:** Rune thưởng việc áp debuff; Whetstone thưởng kết liễu. Đây là công cụ mài sắc của người kết liễu, không phải đặt lại toàn bộ skill.
- **Kết luận:** GIỮ — theo yêu cầu cố định của người dùng. Phải nêu skill kết liễu không có CD và trường hợp CD hiệu dụng 1 không giúp dùng skill sớm hơn ở pha ra lệnh tiếp theo đều không hợp lệ; không hồi lại số lần dùng hữu hạn ngay cả khi ultimate đủ điều kiện. CD2->0 thường tiết kiệm một vòng đấu có thể sử dụng vì cuối vòng đấu đã tự giảm một lần; không được coi mọi phép trừ hai điểm là tiết kiệm hai lượt.

- **Kết luận sau rà soát:** ĐÃ SỬA / LÀM RÕ. Giữ mức giảm 2 chỉ cho skill kết liễu và ArtifactCD2 như yêu cầu; bỏ qua khi việc giảm không thực sự giúp chọn skill sớm hơn ở pha ra lệnh tiếp theo, không chuyển sang skill khác.
- **Cơ chế hiện tại:** Sau khi skill thông thường của người mang trực tiếp giết kẻ địch, chỉ giảm CD đang còn của chính skill kết liễu đó đi 2.
- **Rà phạm vi sử dụng:** Không thấy yêu cầu chỉ một class trong điều kiện kích hoạt. Vẫn phải thỏa trạng thái chiến đấu, kẻ địch, tài nguyên và tương thích chỉ số đã nêu; không khẳng định mọi class có giá trị bằng nhau.
- **Rà ngân sách chỉ số:** GIỮ Attack làm nền người đánh vật lý đã định hình. Nó tăng hit thường và khả năng kết liễu thật giữa lợi ích hữu hạn/có điều kiện; không tăng proc được ghi rõ theo A/P cơ bản. Chỉ số hiện tại: ATK S(12,22).

### oathkeepers-buckle

**Cơ chế hiện hành:** [Oathkeeper's Buckle](artifact-rework-1.3.0.vi.md#oathkeepers-buckle). Nội dung bên dưới ghi lại quy tắc cũ khi review.

**Artifact:** Oathkeeper's Buckle

- **Mục đích:** Bảo vệ nhân vật đang gánh sự chú ý của kẻ địch cho đội khi đồng đội khác dễ tổn thương.
- **Tương thích thực tế/bằng chứng:** Paladin có aggro cơ bản 22 cộng Defiance, Knight 20 cộng Taunt; chọn mục tiêu theo trọng số của quái sử dụng aggro; `data/classes.json` và AI quái. Các ID tham chiếu ở trên nằm trong `data/classes.json`; kẻ địch/hiệu ứng trạng thái được nêu tên nằm trong `data/monsters.json`, `data/monster-skills.json` và `data/status-effects.json`.
- **Tình huống:** Paladin có aggro cao nhất, thực sự mất HP do sát thương, và một Mage khác trong đội dưới 50% maxHP.
- **Lợi ích tăng thêm:** Quy tắc người dùng cấp lá chắn bằng 15% HP hiện tại sau hành động của người mang, 1 lần/vòng đấu và 3 lần/phòng. Ví dụ currentHP200 cho 30, không phải 15% maxHP.
- **Khác biệt khi cạnh tranh ô trang bị:** Wedding Band tạo lá chắn cho đồng đội bị thương; Oathkeeper gia cố người bảo vệ có độ đe dọa cao và chủ ý không hồi HP cho đồng đội.
- **Kết luận:** GIỮ — theo yêu cầu cố định của người dùng. Đồng hạng aggro cao nhất, điều kiện nghiêm ngặt đồng đội <50 và cơ sở HP sau sát thương là yêu cầu thực tế; HP hiện tại giảm có thể khiến lá chắn nhỏ.

- **Kết luận sau rà soát:** GIỮ NGUYÊN. Độ phù hợp cụ thể và giới hạn ở trên hỗ trợ cơ chế hiện tại; điều này chưa xác lập cân bằng thông số cuối cùng.
- **Rà phạm vi sử dụng:** Không thấy yêu cầu chỉ một class trong điều kiện kích hoạt. Vẫn phải thỏa trạng thái chiến đấu, kẻ địch, tài nguyên và tương thích chỉ số đã nêu; không khẳng định mọi class có giá trị bằng nhau.
- **Rà ngân sách chỉ số:** GIỮ nền độ bền vừa phải hỗ trợ vai trò sinh tồn/bảo vệ giữa lợi ích có điều kiện hoặc hữu hạn. Nó tăng khả năng sống thực, không tăng độ lớn proc theo H/A/P cơ bản. Chỉ số hiện tại: DEF D(10,20).

### cracked-bloodstone

**Artifact:** Cracked Bloodstone

- **Mục đích:** Đổi MP dư lấy khả năng hấp thụ sát thương ngay sau một vết thương nghiêm trọng.
- **Tương thích thực tế/bằng chứng:** Blood Pact của Warlock có thể hồi MP, Summoner/Paladin có nhu cầu tài nguyên thực tế; việc trả MP cho skill đã xếp hàng và ràng buộc MP chưa được dành trước trong spec là yếu tố quan trọng. Các ID tham chiếu ở trên nằm trong `data/classes.json`; kẻ địch/hiệu ứng trạng thái được nêu tên nằm trong `data/monsters.json`, `data/monster-skills.json` và `data/status-effects.json`.
- **Tình huống:** Nhân vật hỗ trợ bị thương còn MP dư nhưng chưa thể hồi HP ngay có thể chuyển đổi phần dư có giới hạn; healer đã dành mana cho skill có thể đúng ra không được chuyển đổi.
- **Lợi ích tăng thêm:** Công thức người dùng spent=min(50% current MP,15% current maxMP), shield2*spent, giới hạn tổng lá chắn 50% current maxHP. Ví dụ MP100/100 tiêu 15 và cấp 30 lá chắn, không lập tức cấp 50% HP.
- **Khác biệt khi cạnh tranh ô trang bị:** Khác Heart of Stone, món này tiêu tài nguyên; khác Eternal Vial, nó không hồi HP. Mức trần cao không phải lượng nhận mỗi lần kích hoạt.
- **Kết luận:** GIỮ QUY TẮC NGƯỜI DÙNG, NÊU RÕ ĐÁNH ĐỔI. Tank ít MP nhận lá chắn nhỏ, trong khi chuyển đổi MP của healer có thể gây hại. UI phải có: MP dự kiến còn lại và loại phần dành cho skill; không khẳng định chắc chắn tăng khả năng sống sót ròng hoặc tự nâng tier chỉ vì mức trần.

- **Kết luận sau rà soát:** GIỮ NGUYÊN. Độ phù hợp cụ thể và giới hạn ở trên hỗ trợ cơ chế hiện tại; điều này chưa xác lập cân bằng thông số cuối cùng.
- **Rà phạm vi sử dụng:** Không thấy yêu cầu chỉ một class trong điều kiện kích hoạt. Vẫn phải thỏa trạng thái chiến đấu, kẻ địch, tài nguyên và tương thích chỉ số đã nêu; không khẳng định mọi class có giá trị bằng nhau.
- **Rà ngân sách chỉ số:** BỎ TOÀN BỘ CHỈ SỐ TĨNH. Chuyển MP thành lá chắn định hình món. Bỏ HP dự phòng cộng thêm; ngưỡng theo HP tối đa hiện tại và trần lá chắn50% dùng mức tối đa trang bị thực thấp hơn, giữ nguyên công thức đã yêu cầu. Chỉ số hiện tại: Không có; chỉ cơ chế.

### hollow-reed

**Artifact:** Hollow Reed

- **Mục đích:** Hồi MP gắn với sự bình tĩnh sau khi thực sự trúng đòn mà vẫn ở Calm.
- **Tương thích thực tế/bằng chứng:** Prayer của Acolyte/Blood Pact của Warlock và quản lý Faith của đội giúp duy trì Fear<40; fearPerHit nằm trong survival; Paladin vẫn tích lũy Fear dù bỏ qua hình phạt. Các ID tham chiếu ở trên nằm trong `data/classes.json`; kẻ địch/hiệu ứng trạng thái được nêu tên nằm trong `data/monsters.json`, `data/monster-skills.json` và `data/status-effects.json`.
- **Tình huống:** Nhân vật hỗ trợ sống sót sau đòn nhỏ đầu chuyến thám hiểm đủ sáng và vẫn Calm sau khi tăng Fear; hồi lại MP để hỗ trợ về sau.
- **Lợi ích tăng thêm:** CD2 hồi 0.06 M; ví dụ M100 hồi 6, bằng chi phí Heal rank-I. Không kích hoạt nếu đòn đó đẩy Fear sang Uneasy.
- **Khác biệt khi cạnh tranh ô trang bị:** Gem hoàn phần MP đã tiêu; Reed hồi MP từ sự bình tĩnh dưới áp lực, không tốn đòn đánh thường hay sao chép cơ chế hoàn trả.
- **Kết luận:** GIỮ. Không mô tả là hồi phục vô điều kiện cho tank; người nhận phải thực sự mất HP do sát thương và vẫn Calm sau hiệu ứng Fear của đòn đánh.

- **Kết luận sau rà soát:** GIỮ NGUYÊN. Độ phù hợp cụ thể và giới hạn ở trên hỗ trợ cơ chế hiện tại; điều này chưa xác lập cân bằng thông số cuối cùng.
- **Rà phạm vi sử dụng:** Không thấy yêu cầu chỉ một class trong điều kiện kích hoạt. Vẫn phải thỏa trạng thái chiến đấu, kẻ địch, tài nguyên và tương thích chỉ số đã nêu; không khẳng định mọi class có giá trị bằng nhau.
- **Rà ngân sách chỉ số:** GIỮ MP làm dung lượng trả trước cho skill/summon bên cạnh duy trì hữu hạn hoặc có điều kiện. Tăng MP tối đa không hồi MP khi trang bị hoặc tăng hồi được ghi rõ theo M cơ bản. Chỉ số hiện tại: MP S(20,20).

### second-hand-dial

**Artifact:** Second-Hand Dial

- **Mục đích:** Cho nhân vật chậm/phản kích sức tấn công hữu ích ngay cả giữa các thời điểm đủ điều kiện.
- **Tương thích thực tế/bằng chứng:** Paladin SPD5/aggro22, Knight SPD8, kẻ địch Rat12/Bat18; Speed thực tế khác khóa ưu tiên của skill buff trong chiến đấu. Các ID tham chiếu ở trên nằm trong `data/classes.json`; kẻ địch/hiệu ứng trạng thái được nêu tên nằm trong `data/monsters.json`, `data/monster-skills.json` và `data/status-effects.json`.
- **Tình huống:** Paladin bị Rat nhanh hơn tấn công trong vòng đấu này, đáp trả bằng Cross Slash; mọi hit trực tiếp của hành động hợp lệ đó nhận hệ số theo mục tiêu.
- **Lợi ích tăng thêm:** Luôn có +15% nền; khi sẵn sàng, thưởng theo mục tiêu cho tổng 25/30/40%. Ví dụ bình thường 100 thành 140 khi cả hai điều kiện đúng; trong CD vẫn là 115.
- **Khác biệt khi cạnh tranh ô trang bị:** Hourkeeper Eye mở sơ hở kẻ địch cho cả đội; Dial khuếch đại phản ứng trực tiếp của người mang. Không có SPD hay bắt buộc hành động cuối.
- **Kết luận:** GIỮ — công thức đã chốt của người dùng với phần nền thụ động được duyệt. Việc quy nguồn HP mất trong cùng vòng đấu chỉ tính lượng mất dương thực tế do chính mục tiêu đó gây ra.

- **Kết luận sau rà soát:** GIỮ NGUYÊN. Độ phù hợp cụ thể và giới hạn ở trên hỗ trợ cơ chế hiện tại; điều này chưa xác lập cân bằng thông số cuối cùng.
- **Rà phạm vi sử dụng:** Không thấy yêu cầu chỉ một class trong điều kiện kích hoạt. Vẫn phải thỏa trạng thái chiến đấu, kẻ địch, tài nguyên và tương thích chỉ số đã nêu; không khẳng định mọi class có giá trị bằng nhau.
- **Rà ngân sách chỉ số:** GIỮ KHÔNG CHỈ SỐ. Tăng15% sát thương liên tục cùng phần tăng có điều kiện CD3 đã dùng toàn bộ ngân sách; không thêm chỉ số để giống món khác. Chỉ số hiện tại: Không có; không tăng SPD thường trực hoặc tạm thời.

### ashbound-brooch

**Artifact:** Ashbound Brooch

- **Mục đích:** Cho tank đang bị debuff phản kích bằng lửa thay vì phụ thuộc chỉ số pháp sư.
- **Tương thích thực tế/bằng chứng:** Acid Spit của Slime, Poison Bite của Snake, Ember Lash của Fire Elemental gây trạng thái bất lợi thực sự; Knight có G0, Paladin có A/G, nên cần tỉ lệ theo P. Các ID tham chiếu ở trên nằm trong `data/classes.json`; kẻ địch/hiệu ứng trạng thái được nêu tên nằm trong `data/monsters.json`, `data/monster-skills.json` và `data/status-effects.json`.
- **Tình huống:** Knight đang có Acid Burn nhận đòn khác và đáp trả bằng đòn lửa; điểm yếu lửa của undead có thể khuếch đại, miễn nhiễm của Fire Elemental có thể vô hiệu.
- **Lợi ích tăng thêm:** Ba đòn trong phòng sử dụng sức tấn công lửa 0.35 P. Ví dụ A100/G0 dùng 35 trước phòng thủ; khai báo lửa rõ ràng ghi đè loại vật lý/phép mặc định của P.
- **Khác biệt khi cạnh tranh ô trang bị:** Thorned Armor phản kích vật lý vô điều kiện; Brooch riêng biệt biến trạng thái bất lợi đang có thành đáp trả bằng lửa.
- **Kết luận:** GIỮ. Xác định ảnh chụp trạng thái bất lợi sau hành động địch để thời điểm debuff mới áp nhất quán; không khẳng định hữu dụng chung trước kẻ địch miễn nhiễm lửa.

- **Kết luận sau rà soát:** GIỮ NGUYÊN. Độ phù hợp cụ thể và giới hạn ở trên hỗ trợ cơ chế hiện tại; điều này chưa xác lập cân bằng thông số cuối cùng.
- **Rà phạm vi sử dụng:** Không thấy yêu cầu chỉ một class trong điều kiện kích hoạt. Vẫn phải thỏa trạng thái chiến đấu, kẻ địch, tài nguyên và tương thích chỉ số đã nêu; không khẳng định mọi class có giá trị bằng nhau.
- **Rà ngân sách chỉ số:** GIỮ nền độ bền vừa phải hỗ trợ vai trò sinh tồn/bảo vệ giữa lợi ích có điều kiện hoặc hữu hạn. Nó tăng khả năng sống thực, không tăng độ lớn proc theo H/A/P cơ bản. Chỉ số hiện tại: DEF D(8,16).

### alchemists-stopcock

**Artifact:** Alchemist's Stopcock

- **Mục đích:** Tăng lượng hồi phục hữu ích từ vật phẩm chiến đấu đã tiêu thụ, tiết kiệm nguồn tiếp tế hữu hạn.
- **Tương thích thực tế/bằng chứng:** `data/items.json`: Small Health Potion60, Small Mana Potion30, Field Tonic90; dùng vật phẩm thay một hành động skill trong chiến đấu. Các ID tham chiếu ở trên nằm trong `data/classes.json`; kẻ địch/hiệu ứng trạng thái được nêu tên nằm trong `data/monsters.json`, `data/monster-skills.json` và `data/status-effects.json`.
- **Tình huống:** Healer dùng mana potion cần thiết trong trận guard; bản thân hành động dùng vật phẩm đã có ích ngay cả khi không có Artifact.
- **Lợi ích tăng thêm:** Ba hành động dùng vật phẩm trong phòng tăng 40% hồi phục: ví dụ potion 60->84 HP, 30->42 MP, vẫn giới hạn theo tài nguyên thiếu. Không thể tự tạo lợi ích hồi phục trên món không có hồi phục.
- **Khác biệt khi cạnh tranh ô trang bị:** Chalice/Wrap kích hoạt từ skill hồi HP thông thường; Stopcock chuyên vật phẩm tiêu hao, không tốn hành động thứ hai nhưng vẫn tiêu đồ trong túi.
- **Kết luận:** GIỮ. Ghi rõ không tương thích lệnh cấm nhận MP của Famine Cup và tránh kích hoạt khi potion hoàn toàn lãng phí hay vật phẩm chỉ giải trạng thái.

- **Kết luận sau rà soát:** GIỮ NGUYÊN. Độ phù hợp cụ thể và giới hạn ở trên hỗ trợ cơ chế hiện tại; điều này chưa xác lập cân bằng thông số cuối cùng.
- **Rà phạm vi sử dụng:** Không thấy yêu cầu chỉ một class trong điều kiện kích hoạt. Vẫn phải thỏa trạng thái chiến đấu, kẻ địch, tài nguyên và tương thích chỉ số đã nêu; không khẳng định mọi class có giá trị bằng nhau.
- **Rà ngân sách chỉ số:** BỎ TOÀN BỘ CHỈ SỐ TĨNH. Khuếch đại hồi phục từ vật phẩm hỗ trợ cả người cần HP hoặc MP; MP thường trực người mang là dự trữ thêm, không phải cơ chế hồi phục. Chỉ số hiện tại: Không có; chỉ cơ chế.

### mourners-bell

**Artifact:** Mourner's Bell

- **Mục đích:** Biến lần giết thực sự thành sự bình tĩnh cho đội, hỗ trợ đội hình tấn công không có người chuyên giảm Fear.
- **Tương thích thực tế/bằng chứng:** Rogue kết liễu/Volley của Archer thực sự có thể trực tiếp giết địch; Fear ảnh hưởng độ chính xác của nhân vật không phải Paladin ở 40 và sát thương ở 70; survival có giảm Fear thông thường khi thắng riêng biệt. Các ID tham chiếu ở trên nằm trong `data/classes.json`; kẻ địch/hiệu ứng trạng thái được nêu tên nằm trong `data/monsters.json`, `data/monster-skills.json` và `data/status-effects.json`.
- **Tình huống:** Nhân vật tấn công giết một Goblin trong khi còn kẻ địch khác; Fear của Mage/Acolyte đồng minh có thể xuống dưới ngưỡng phạt trước các hành động còn lại của họ.
- **Lợi ích tăng thêm:** Hai lần lan hiệu ứng trong phòng giảm 10 Fear cho mọi thành viên khác còn sống; tối đa 30 điểm cho đội mỗi lần nếu cả bốn sống. Không ảnh hưởng người mang.
- **Khác biệt khi cạnh tranh ô trang bị:** Pendant/Reed lo cho bản thân; Bell giảm Fear cho đội nhờ kết liễu và không yêu cầu hành động hỗ trợ.
- **Kết luận:** GIỮ. Khi giết cuối cùng, chỉ áp phần hồi phục có ích trước/cùng giảm Fear thắng trận thông thường; không tính trùng phần giảm Fear thắng trận thành đóng góp vật phẩm.

- **Kết luận sau rà soát:** GIỮ NGUYÊN. Độ phù hợp cụ thể và giới hạn ở trên hỗ trợ cơ chế hiện tại; điều này chưa xác lập cân bằng thông số cuối cùng.
- **Rà phạm vi sử dụng:** Không thấy yêu cầu chỉ một class trong điều kiện kích hoạt. Vẫn phải thỏa trạng thái chiến đấu, kẻ địch, tài nguyên và tương thích chỉ số đã nêu; không khẳng định mọi class có giá trị bằng nhau.
- **Rà ngân sách chỉ số:** BỎ TOÀN BỘ CHỈ SỐ TĨNH. Kill đã giảm Fear đồng đội. HP thêm cho người mang không tăng lượng giảm và không thuộc lợi ích tinh thần cho đội. Chỉ số hiện tại: Không có; chỉ cơ chế.

### tethered-needle

**Cơ chế hiện hành:** [Tethered Needle](artifact-rework-1.3.0.vi.md#tethered-needle). Nội dung bên dưới ghi lại quy tắc cũ khi review.

**Artifact:** Tethered Needle

- **Mục đích:** Thêm bảo vệ về sau cho một lần hồi HP thực nhận mà không chuyển lượng hồi ấy sang người khác.
- **Tương thích thực tế/bằng chứng:** Heal của Acolyte, Lay on Hands của Paladin, Healing Draught của Plague Doctor; xử lý HP thiếu thông thường trong resolver. Các ID tham chiếu ở trên nằm trong `data/classes.json`; kẻ địch/hiệu ứng trạng thái được nêu tên nằm trong `data/monsters.json`, `data/monster-skills.json` và `data/status-effects.json`.
- **Tình huống:** Acolyte hồi HP cho Knight aggro cao, người có khả năng nhận đòn khác trước khi healer được hành động lại.
- **Lợi ích tăng thêm:** Ba lá chắn trong phòng bằng 35% HP thực hồi trên người nhận hồi phục hiệu quả đầu tiên. Ví dụ hồi 80 cấp 28 lá chắn, giới hạn bởi ngân sách lá chắn người nhận.
- **Khác biệt khi cạnh tranh ô trang bị:** Half Chalice hồi HP cho đồng đội khác; Needle bảo vệ đồng đội được hồi ban đầu; Linen Wrap hồi HP cho người thi triển.
- **Kết luận:** GIỮ. Hồi thừa khi đầy HP không được dệt lá chắn từ lượng hồi thực bằng không. Tuân thủ quy tắc chung về người nhận đầu tiên và không kích hoạt đệ quy từ hồi HP của Artifact.

- **Kết luận sau rà soát:** GIỮ NGUYÊN. Độ phù hợp cụ thể và giới hạn ở trên hỗ trợ cơ chế hiện tại; điều này chưa xác lập cân bằng thông số cuối cùng.
- **Rà phạm vi sử dụng:** Chuyên vai trò hồi HP: Acolyte, Plague Doctor và Paladin có hồi lặp lại thật; xét riêng mức tận dụng MAG.
- **Rà ngân sách chỉ số:** BỎ TOÀN BỘ CHỈ SỐ TĨNH. Chuyển35% hồi HP hiệu quả sang lá chắn là lý do chọn. Bỏ ngân sách Magic thường cộng thêm; Paladin có Magic Power thực nhưng hồi theo HP và cơ chế chuyển này không cần chỉ số đó. Chỉ số hiện tại: Không có; chỉ cơ chế.

### wardens-key

**Cơ chế hiện hành:** [Warden's Key](artifact-rework-1.3.0.vi.md#wardens-key). Nội dung bên dưới ghi lại quy tắc cũ khi review.

**Artifact:** Warden's Key

- **Mục đích:** Giảm cái giá phải trả của người bảo vệ khi thực sự nhận đòn thay.
- **Tương thích thực tế/bằng chứng:** Interpose/Watchful của Knight trong dữ liệu class và `interception.ts`; Guardian Ember đã nâng tier có thể cung cấp riêng khả năng chắc chắn nhận đòn thay khi đủ điều kiện. Các ID tham chiếu ở trên nằm trong `data/classes.json`; kẻ địch/hiệu ứng trạng thái được nêu tên nằm trong `data/monsters.json`, `data/monster-skills.json` và `data/status-effects.json`.
- **Tình huống:** Knight nhận thay đòn đơn mục tiêu của Bat nhắm vào Mage và giảm sát thương của chính hành động đã chuyển hướng.
- **Lợi ích tăng thêm:** CD2 giảm 25% sát thương hành động nhận vào hợp lệ. Ví dụ sau xử lý thông thường còn 40 thì thành 30, tiết kiệm 10; bảo vệ trước khi mất HP.
- **Khác biệt khi cạnh tranh ô trang bị:** Wooden Shield chặn lượng cố định có trần của một hit đơn mục tiêu, không cần nhận thay; Key giảm sát thương toàn bộ hành động được nhận thay và vẫn cần nhận thay thực.
- **Kết luận:** GIỮ. Knight phù hợp tự nhiên, không phải mọi tank. Không thể gọi ngược sát thương AoE là nhận đòn thay.

- **Kết luận sau rà soát:** MỞ LẠI — cần mở rộng phạm vi. Nhận đòn thay tự nhiên chỉ có Knight; người mang khác cần thêm Artifact nhận thay. Hướng trong phần rà phạm vi chưa phải cơ chế đã áp dụng.
- **Rà phạm vi sử dụng:** CẦN MỞ RỘNG. Nhận đòn thay tự nhiên chỉ có Knight; người mang khác cần thêm Artifact nhận thay.
- **Rà ngân sách chỉ số:** GIỮ bộ độ bền bảo vệ: vai trò nhận thay hiện tại cần sống qua sát thương chuyển hướng. Thiết kế mở phạm vi riêng vẫn chưa chốt; xóa chỉ số không thay thế sửa hạn chế đó. Chỉ số hiện tại: DEF D(10,20).

### ember-wick

**Cơ chế hiện hành:** [Ember Wick](artifact-rework-1.3.0.vi.md#ember-wick). Nội dung bên dưới ghi lại quy tắc cũ khi review.

**Artifact:** Ember Wick

- **Mục đích:** Thêm một kênh áp lực thiêu đốt thứ hai vào phép kiểm soát trạng thái thực sự khi duy trì Faith.
- **Tương thích thực tế/bằng chứng:** Hex của Warlock chắc chắn áp Hexed rank1, Poison Bomb của Rogue có Poison, Jeer của Jester áp Weakened; Burning hiện có lượng thô 6+3% maxHP/mỗi tick; Faith suy giảm trong survival. Các ID tham chiếu ở trên nằm trong `data/classes.json`; kẻ địch/hiệu ứng trạng thái được nêu tên nằm trong `data/monsters.json`, `data/monster-skills.json` và `data/status-effects.json`.
- **Tình huống:** Warlock trong chuyến thám hiểm có Faith cao dùng Hex lên undead, thêm sát thương lửa khai thác đúng điểm yếu chủng tộc.
- **Lợi ích tăng thêm:** Ba lần áp Burning trong phòng, mỗi lần kéo dài 2 tick đầu vòng đấu tương lai. Ví dụ targetHP200 cho 12 thô/tick trước phòng thủ/kháng, cộng khả năng tận dụng điểm yếu lửa của undead.
- **Khác biệt khi cạnh tranh ô trang bị:** Venom Dagger áp Poison từ hành động trực tiếp bất kể Faith; Wick mở rộng vai trò debuff sẵn có sang lửa và có thể hoạt động với debuff không gây sát thương.
- **Kết luận:** GIỮ với điều kiện loại trường hợp không thay đổi trạng thái được xác định chính xác. Không tiêu lượt phòng khi áp Burning mà trạng thái vốn không đổi; Fireball đã làm mục tiêu Burning không được lãng phí vật phẩm chỉ vì Burning là trạng thái bất lợi của hành động ấy.

- **Kết luận sau rà soát:** ĐÃ SỬA / LÀM RÕ. Bỏ qua Burning bổ sung không làm thay đổi trạng thái trước khi thử áp; lần thử có ý nghĩa nhưng bị kháng vẫn tuân theo quy tắc tiêu lượt áp trạng thái thông thường.
- **Cơ chế hiện tại:** Sau khi người mang áp trạng thái bất lợi bằng skill trong lúc Faith ít nhất 60, thêm Burning trong 2 tick lên kẻ địch ấy.
- **Rà phạm vi sử dụng:** Không thấy yêu cầu chỉ một class trong điều kiện kích hoạt. Vẫn phải thỏa trạng thái chiến đấu, kẻ địch, tài nguyên và tương thích chỉ số đã nêu; không khẳng định mọi class có giá trị bằng nhau.
- **Rà ngân sách chỉ số:** BỎ TOÀN BỘ CHỈ SỐ TĨNH. Faith cùng gán trạng thái có hại thực mở hiệu ứng nguyên tố; sát thương trạng thái cố định không được tăng bởi MAG cộng thêm. Chỉ số hiện tại: Không có; chỉ cơ chế.

### binding-spool

**Cơ chế hiện hành:** [Binding Spool](artifact-rework-1.3.0.vi.md#binding-spool). Nội dung bên dưới ghi lại quy tắc cũ khi review.

**Artifact:** Binding Spool

- **Mục đích:** Bảo vệ summon đang có và bị thương thay vì ép triệu hồi liên tục.
- **Tương thích thực tế/bằng chứng:** Goblin/Spirit/Golem của Summoner có HP/hồ sơ hành động trong `data/summons.json`; luồng lượt summon nằm trong `combat.ts`; Shadow Clone là mồi nhử chủ động có nổ khi chết, không đương nhiên là mục tiêu nên bảo vệ. Các ID tham chiếu ở trên nằm trong `data/classes.json`; kẻ địch/hiệu ứng trạng thái được nêu tên nằm trong `data/monsters.json`, `data/monster-skills.json` và `data/status-effects.json`.
- **Tình huống:** Healer Spirit sống sót với HP thấp và có thể hồi HP thêm lần nữa nếu lá chắn nhỏ chặn đòn tiếp theo.
- **Lợi ích tăng thêm:** CD2 cấp lá chắn 0.15 baseHP của summon cho một summon sở hữu hợp lệ. Ví dụ baseHP100 cho 15; không kế thừa ngân sách lá chắn của nhân vật hay thêm hành động.
- **Khác biệt khi cạnh tranh ô trang bị:** Baton cải thiện hiệu quả summon đang có; Spool kéo dài sự hiện diện; Crown Unburied thưởng khi chúng rời đi, nên có thể là kế hoạch thay thế.
- **Kết luận:** GIỮ và công khai điều kiện tương thích: không tự động khuyến nghị cho lối chơi clone tiêu hao/hết hạn; hết hạn theo số hành động vẫn xảy ra dù có lá chắn. Việc nhắm mục tiêu thực tế gồm summon qua `combat.ts::livingPlayerSideEnemyFacingRefs` và `monsterAI.ts::pickTargets`, nên sự kiện cần bảo vệ là có thật. Lá chắn không ngăn hết hạn maxActions. Shadow Clone có 2 hành động, đòn thường Attack bằng không/áp Bleeding khi trúng cùng nổ khi chết; không phải đơn vị hoàn toàn không hành động.

- **Kết luận sau rà soát:** MỞ LẠI — cần mở rộng phạm vi. Summoner và Ninja có triệu hồi, nhưng bảo vệ clone cố định20HP, tồn tại hai hành động không tương đương duy trì đồng hành chủ động của Summoner. Hướng trong phần rà phạm vi chưa phải cơ chế đã áp dụng.
- **Rà phạm vi sử dụng:** CẦN MỞ RỘNG. Summoner và Ninja có triệu hồi, nhưng bảo vệ clone cố định20HP, tồn tại hai hành động không tương đương duy trì đồng hành chủ động của Summoner.
- **Rà ngân sách chỉ số:** GIỮ MP làm dung lượng trả trước cho skill/summon bên cạnh duy trì hữu hạn hoặc có điều kiện. Tăng MP tối đa không hồi MP khi trang bị hoặc tăng hồi được ghi rõ theo M cơ bản. Chỉ số hiện tại: MP S(20,18).

### scholars-insight

**Cơ chế hiện hành:** [Scholar's Insight](artifact-rework-1.3.0.vi.md#scholars-insight). Nội dung bên dưới ghi lại quy tắc cũ khi review.

**Artifact:** Scholar's Insight

- **Mục đích:** Cho buff hỗ trợ hữu ích có trả MP đồng thời bổ sung tài nguyên thi triển cho người nhận.
- **Tương thích thực tế/bằng chứng:** Heal của Acolyte thêm Consoled, Prayer thêm Fortify; Rally của Knight thêm Rallied; Blood Pact của Warlock áp Pact và hồi MP trong dữ liệu class. Các ID tham chiếu ở trên nằm trong `data/classes.json`; kẻ địch/hiệu ứng trạng thái được nêu tên nằm trong `data/monsters.json`, `data/monster-skills.json` và `data/status-effects.json`.
- **Tình huống:** Acolyte hồi HP cho Mage đồng minh bị thương và áp/làm mới Consoled, trả thêm ít MP trong khi thực hiện hỗ trợ cần thiết.
- **Lợi ích tăng thêm:** Hai hiệu ứng trong phòng hồi 6% baseMP người nhận nhưng dùng chung ngân sách 80% chi phí nguồn thực trả. Ví dụ recipientM100/cost6 đề xuất 6, nhưng tổng hồi dựa trên chi phí không thể vượt 4.8 trước làm tròn.
- **Khác biệt khi cạnh tranh ô trang bị:** Small Gem hoàn cho người mang; Insight chuyển giá trị sang đồng đội được hỗ trợ và không tạo mana từ buff không đổi.
- **Kết luận:** GIỮ ở Rare. Kiểm tra làm mới thực sự tăng thời lượng còn lại hữu ích; không kích hoạt từ buff bản thân rẻ nhưng không có tác dụng hoặc âm thầm bỏ qua trần chi phí thực dùng chung.

- **Kết luận sau rà soát:** GIỮ NGUYÊN. Độ phù hợp cụ thể và giới hạn ở trên hỗ trợ cơ chế hiện tại; điều này chưa xác lập cân bằng thông số cuối cùng.
- **Rà phạm vi sử dụng:** Có đường skill buff đồng đội thật từ Knight/Acolyte/Ninja/Jester/Paladin/Summoner khi thỏa mục tiêu/trạng thái/chi phí; không khóa một class.
- **Rà ngân sách chỉ số:** BỎ TOÀN BỘ CHỈ SỐ TĨNH. Buff đồng đội có ích có trả MP chuyển chi phí thực có trần sang MP đồng đội. MAG không tăng ngân sách đó và không hữu ích với mọi class hỗ trợ tự nhiên. Chỉ số hiện tại: Không có; chỉ cơ chế.

### vigil-cloth

**Cơ chế hiện hành:** [Vigil Cloth](artifact-rework-1.3.0.vi.md#vigil-cloth). Nội dung bên dưới ghi lại quy tắc cũ khi review.

**Artifact:** Vigil Cloth

- **Mục đích:** Kết hợp hồi HP hiệu quả với hỗ trợ Fear vừa phải cho chính đồng đội được hồi.
- **Tương thích thực tế/bằng chứng:** Heal/Mass Heal của Acolyte, Lay on Hands của Paladin, Healing Draught của Plague Doctor; Heal thông thường đã có Consoled giảm Fear tăng thêm, không giống giảm trực tiếp. Các ID tham chiếu ở trên nằm trong `data/classes.json`; kẻ địch/hiệu ứng trạng thái được nêu tên nằm trong `data/monsters.json`, `data/monster-skills.json` và `data/status-effects.json`.
- **Tình huống:** Healer hồi HP cho Archer đang Panicked ở 75; mức giảm 8 điểm của vật phẩm đưa xuống 67 cho các kiểm tra độ chính xác/sát thương sau đó.
- **Lợi ích tăng thêm:** Ba lần giảm 8 trong phòng trên thành viên khác đầu tiên được hồi HP thực, tối đa 24. Không hứa giảm Fear toàn đội từ Mass Heal.
- **Khác biệt khi cạnh tranh ô trang bị:** Half Chalice thêm HP cho người khác; Cloth ổn định người được hồi ban đầu. Consoled giảm Fear phát sinh về sau, còn Cloth lập tức xóa Fear đang có.
- **Kết luận:** GIỮ ở Rare. Phải thực sự thiếu HP; khi đầy HP, dùng Prayer/Rally có ích thay vì Heal lấp lượt để khai thác giảm Fear.

- **Kết luận sau rà soát:** GIỮ NGUYÊN. Độ phù hợp cụ thể và giới hạn ở trên hỗ trợ cơ chế hiện tại; điều này chưa xác lập cân bằng thông số cuối cùng.
- **Rà phạm vi sử dụng:** Chuyên vai trò hồi HP: Acolyte, Plague Doctor và Paladin có hồi lặp lại thật; xét riêng mức tận dụng MAG.
- **Rà ngân sách chỉ số:** GIỮ HP làm nền sống sót vừa phải cho healer. Chỉ8 Fear qua ba lần hồi hiệu quả là ngân sách có điều kiện nhỏ; không bỏ rồi mặc định cơ chế đơn lẻ đủ mạnh cho Rare. Chỉ số hiện tại: HP S(35,16).

## Unique — 33 mục
### guardians-unburnt-ember

**Artifact:** Guardian's Unburnt Ember

- **Mục đích:** Người hộ vệ đơn mục tiêu khẩn cấp giữ mạng đồng đội nguy cấp mà không yêu cầu người mang vốn phải là Knight.

- **Tương thích thực tế/bằng chứng:** Interpose/Watchful của Knight trong data/classes.json và src/engine/interception.ts xác lập quy tắc nhận đòn thay thực sự. Artifact còn tự cấp khả năng nhận đòn thay theo yêu cầu người dùng; Paladin không tự nhiên nhận đòn thay qua Guardian Angel. Ở cấp 38, Knight có H717, DEF75 cơ bản theo data/level-growth.json + data/growth-weights.json + party.ts characterBaseStats.

- **Tình huống:** Đòn tấn công cơ hội hiện có của Goblin nhắm vào đồng đội dưới nửa HP; hoặc venom-bite của Giant Spider nhắm thành viên bị thương và có Webbed. Cả hai đều là hành động gây sát thương đơn mục tiêu đang tồn tại (data/monsters.json, data/monster-skills.json). Không thể thay thế bảo vệ trước AoE fire-breath của Dragon.

- **Lợi ích tăng thêm:** Nếu hành động nhận thay làm Knight mất 100 HP và vẫn sống, lượng hồi đề xuất là round(0.01*717+0.5*100)=57; người mang mất ròng 43 trong khi đồng đội nguy cấp tránh được hành động ấy. Giảm năm Fear là riêng biệt. Tối đa 3 lần can thiệp/phòng và 1 lần/vòng đấu; không hồi sinh khi sự kiện gây chết.

- **Khác biệt khi cạnh tranh ô trang bị:** Warden Key giảm sát thương của lần nhận đòn thay vốn sẵn có; Pallbearer Chain hồi HP cho đồng đội được bảo vệ; món này tự cung cấp nhận đòn thay cùng hồi phục cho người mang. Cùng họ cơ chế, khác người hưởng lợi và năng lực còn thiếu.

- **Kết luận:** GIỮ công thức đã chốt của người dùng. Làm rõ chuyển mục tiêu nhờ Artifact vẫn thuộc hành động địch gốc; các bộ lắng nghe nhận đòn thay thông thường có thể quan sát, trong khi hồi HP/giảm Fear kết thúc chuỗi của nó không được kích hoạt đệ quy.

- **Kết luận sau rà soát:** GIỮ NGUYÊN. Độ phù hợp cụ thể và giới hạn ở trên hỗ trợ cơ chế hiện tại; điều này chưa xác lập cân bằng thông số cuối cùng.
- **Rà phạm vi sử dụng:** Không thấy yêu cầu chỉ một class trong điều kiện kích hoạt. Vẫn phải thỏa trạng thái chiến đấu, kẻ địch, tài nguyên và tương thích chỉ số đã nêu; không khẳng định mọi class có giá trị bằng nhau.
- **Rà ngân sách chỉ số:** GIỮ bộ phòng thủ hiện có cho sinh tồn thường giữa các lần bảo vệ có điều kiện. Iron Heel giữ đánh đổi chậm Speed có chủ đích; Guardian Ember cần sống khi nhận thay; bỏ Defense không sửa phụ thuộc nguồn lá chắn chưa chốt của Mirrored. Chỉ số hiện tại: DEF D(10,20).

### runners-ankle-cord

**Artifact:** Runner's Ankle Cord

- **Mục đích:** Tạo đà dọn địch bằng sát thương vật lý kéo dài suốt chiến đấu, hữu ích khi dự kiến một nhân vật nhanh kết liễu địch yếu trước khi xử lý mối đe dọa còn lại.

- **Tương thích thực tế/bằng chứng:** Rogue có SPD20/A18 cơ bản, Ninja16/A12 và Archer13/A17 trong data/classes.json. Slime có SPD5, Skeleton8 và Goblin16 trong data/monsters.json. Speed không tăng theo cấp; hệ số hiện tại có ý nghĩa. Rogue cấp 38 có A155/H614 cơ bản.

- **Tình huống:** Rogue kết liễu Slime khi còn quái khác trong phòng; sau khi CD2 sẵn sàng, kết liễu địch chậm hơn khác nếu phòng đủ dài. Guard đơn lẻ không có lính phụ không đem lại stack trước khi kết liễu; raise-the-dead của Lich là skill guard thực sự tạo lính phụ.

- **Lợi ích tăng thêm:** Mỗi stack thành công trên Rogue38 cho31 Attack và1SPD; hai stack cho62 Attack và2SPD, ngoài SPD2 thường trực. Một stack mỗi hành động, không mỗi kill AoE. Không cộng HP thường trực thêm.

- **Khác biệt khi cạnh tranh ô trang bị:** Featherweight Boots lập tức tận dụng chênh lệch Speed thực tế cho số hành động sát thương hữu hạn; Runner cần kết liễu và cải thiện hiệu suất chiến đấu sau đó. Executioner Whetstone thay vào đó phục hồi CD skill kết liễu.

- **Kết luận:** GIỮ quy tắc đã chốt của người dùng; UI phải phân biệt gặp nhiều địch/lính phụ với phòng chỉ có boss, không hứa hai stack trong trận ngắn.

- **Kết luận sau rà soát:** GIỮ NGUYÊN. Độ phù hợp cụ thể và giới hạn ở trên hỗ trợ cơ chế hiện tại; điều này chưa xác lập cân bằng thông số cuối cùng.
- **Rà phạm vi sử dụng:** Vai trò vật lý có nhiều class tấn công tự nhiên; xét bộ Attack, trạng thái mục tiêu và loại hit thật, không yêu cầu một class cụ thể.
- **Rà ngân sách chỉ số:** GỌN LẠI. Giữ2SPD khởi đầu và toàn bộ đà Attack/Speed đã yêu cầu; bỏ HP thường trực cộng kèm không liên quan. Chỉ số hiện tại: SPD +2.

### surgeons-hook

**Artifact:** Surgeon's Hook

- **Mục đích:** Kéo dài hệ thống Bleeding đã thiết lập và cho các lần áp của người mang cung cấp stack thứ sáu trong trận dài trước địch không miễn nhiễm.

- **Tương thích thực tế/bằng chứng:** throwing-knives và shuriken-storm của Ninja áp bleeding trong 3 tick; death-mark chắc chắn áp và tăng offenseMultiplier thêm 5 điểm mỗi stack Bleeding (data/classes.json). bleeding trong data/status-effects.json hiện có trần 5 và tăng tuyến tính +100% mỗi stack thêm. Kẻ địch bộ xương miễn nhiễm bleeding (data/monster-races.json); Giant Spider thuộc beast/vermin không miễn nhiễm bleeding.

- **Tình huống:** Trước Giant Spider, Ninja dùng skill Bleeding thông thường trong khi nguồn khác hỗ trợ stack/thời lượng. Hook có thể kéo dài họ trạng thái đang tồn tại sau sát thương trực tiếp và cấp stack thứ sáu khi đã có 5. Đây là chuyên môn giữa/cuối trận, không phải lợi ích mở đầu.

- **Lợi ích tăng thêm:** Với cùng độ mạnh/phòng thủ, sáu so với năm stack nghĩa là tăng 20% ngân sách tick Bleeding danh nghĩa. Sức tấn công Death Mark tăng từ 125% ở 5 lên 130% ở 6 trước hệ số khác: tăng 4% thành phần sức tấn công, không phải thêm 5% sát thương cuối. Kéo dài +1 tick cũng có thể giữ toàn bộ bó stack đang có.

- **Khác biệt khi cạnh tranh ô trang bị:** Red Glass Ampoule tiêu một stack cho một hit; Bloodthirsty tiêu một tick thời lượng tương lai đổi HP. Hook tạo/duy trì khả năng tích trạng thái thay vì tiêu nó.

- **Kết luận:** GIỮ trần 6/CD3 đã chốt của người dùng. Không khẳng định một Ninja đơn độc dễ đạt 6 mỗi phòng; món chỉ cơ chế này không có lợi ích trước mục tiêu miễn nhiễm bleeding. Hiển thị yêu cầu chuẩn bị và phân biệt áp mới thông thường với callback Artifact kết thúc chuỗi cùng hành động gốc.

- **Kết luận sau rà soát:** GIỮ NGUYÊN. Độ phù hợp cụ thể và giới hạn ở trên hỗ trợ cơ chế hiện tại; điều này chưa xác lập cân bằng thông số cuối cùng.
- **Rà phạm vi sử dụng:** Nhiều người đánh trực tiếp kéo dài được Bleeding có sẵn và bổ sung stack thứ sáu cá nhân; class mở điều kiện tự nhiên trong đội là Ninja, không phải mọi class vật lý. Giữ cơ chế người dùng chốt: trần chung5/cá nhân6/CD3 và hiển thị phụ thuộc đội hình.
- **Rà ngân sách chỉ số:** BỎ TOÀN BỘ CHỈ SỐ TĨNH. Quyền stack thứ sáu cá nhân và kéo dài thời hạn là chuyên môn của món; không phần nào tăng theo Attack thường trực. Chỉ số hiện tại: Không có; chỉ cơ chế.

### spiked-cloak

**Cơ chế hiện hành:** [Spiked Cloak](artifact-rework-1.3.0.vi.md#spiked-cloak). Nội dung bên dưới ghi lại quy tắc cũ khi review.

**Artifact:** Spiked Cloak

- **Mục đích:** Phản kích cho tank vật lý, trả sát thương sau khi sống sót trước đòn trực tiếp đồng thời cấp Defense bền vững ngay từ đầu.

- **Tương thích thực tế/bằng chứng:** Engage của Knight khiêu khích/phản công; Interpose hút đòn nhắm vào đồng đội. Defiance của Paladin tăng aggro và Retribution vốn trả sát thương (data/classes.json). Phản sát thương đề xuất là hiệu ứng kết thúc chuỗi, không phải thêm đòn đánh thường thông thường. Ở cấp 38 Knight A103/DEF75, Paladin A61/DEF79.

- **Tình huống:** Knight nhận shield-bash của Skeleton Guard hoặc measured-cut của Dark Knight, hoặc chủ động Interpose một đòn. DoT/chi phí HP và đòn bị hấp thụ toàn bộ không cung cấp HP mất thực để phản sát thương.

- **Lợi ích tăng thêm:** Mất 100 HP thực trả 40, giới hạn bởi 60%A: trần Knight38 là 61.8, Paladin38 là 36.6. Defense D(12,24) cấp max(12,round((40+75)*.24))=28 Defense thêm cho Knight, ngay cả khi không trúng đòn. Giảm sát thương tốt hơn làm giảm lượng phản; đây không phải sát thương miễn phí.

- **Khác biệt khi cạnh tranh ô trang bị:** Thorned Armor tạo đòn vật lý 45%A tối đa 3 lần/phòng; Cloak trả theo HP thực mất và lặp lại CD2. Cách tăng theo chỉ số, phòng thủ và giá trị trong trận dài khác nhau.

- **Kết luận:** GIỮ, ghi rõ tương thích tank vật lý. Không quảng bá phản kích cho mọi class: Mage có A3 cơ bản nên trần gần 2 dù G cao. Người dùng phép A thấp nên chọn Ashbound Brooch hoặc món phòng thủ khác.

- **Kết luận sau rà soát:** GIỮ NGUYÊN. Độ phù hợp cụ thể và giới hạn ở trên hỗ trợ cơ chế hiện tại; điều này chưa xác lập cân bằng thông số cuối cùng.
- **Rà phạm vi sử dụng:** Vai trò vật lý có nhiều class tấn công tự nhiên; xét bộ Attack, trạng thái mục tiêu và loại hit thật, không yêu cầu một class cụ thể.
- **Rà ngân sách chỉ số:** GIỮ nền độ bền vừa phải hỗ trợ vai trò sinh tồn/bảo vệ giữa lợi ích có điều kiện hoặc hữu hạn. Nó tăng khả năng sống thực, không tăng độ lớn proc theo H/A/P cơ bản. Chỉ số hiện tại: DEF D(12,24).

### serpent-ring

**Cơ chế hiện hành:** [Serpent Ring](artifact-rework-1.3.0.vi.md#serpent-ring). Nội dung bên dưới ghi lại quy tắc cũ khi review.

**Artifact:** Serpent Ring

- **Mục đích:** Chuyển Poison và tạo cơ hội tăng sát thương hành động tiếp theo khi một kẻ địch đang nhiễm độc chết trong trận nhiều địch.

- **Tương thích thực tế/bằng chứng:** poison-coat khi trúng, poison-bomb và Venomcraft của Rogue tạo bộ Poison tự vận hành thực sự; spreading-toxic-fog của Plague Doctor có thể cung cấp Poison cho đội (data/classes.json). Món không có bộ Attack tĩnh; người mang vật lý hoặc phép dùng được Poison của đội và G0 của Rogue không làm giảm thưởng sát thương phần trăm.

- **Tình huống:** Rogue đầu độc nhiều địch thường, sau đó đòn trực tiếp của đội kết liễu một con, chuyển Poison sang địch sống khác. Khi kết liễu boss cuối đơn độc không có mục tiêu phụ nên không hứa kích hoạt. Lần giết bằng tick Poison hoàn toàn bắt nguồn từ Artifact bị loại theo quy tắc nguồn kết thúc chuỗi của spec.

- **Lợi ích tăng thêm:** Một lần kích hoạt hợp lệ thêm một lần áp Poison I thông thường kéo dài 2 tick và +20% sát thương trực tiếp người mang ở hành động gây sát thương kế tiếp, tối đa 2 lần/phòng. Kháng trạng thái/miễn nhiễm poison vẫn giới hạn chuyển độc.

- **Khác biệt khi cạnh tranh ô trang bị:** Venomous Dagger gieo Poison không cần địch chết; Ossuary Lantern biến địch chết khi có trạng thái bất lợi thành sát thương phép; Ring mang trạng thái sang tiếp và chuẩn bị cho chính người mang.

- **Kết luận:** GIỮ với lưu ý nguồn/mục tiêu phụ được hiển thị. Không tiêu lượt khi không còn địch phụ hợp lệ; không dùng mục tiêu undead/miễn nhiễm poison làm ví dụ.

- **Kết luận sau rà soát:** GIỮ NGUYÊN. Độ phù hợp cụ thể và giới hạn ở trên hỗ trợ cơ chế hiện tại; điều này chưa xác lập cân bằng thông số cuối cùng.
- **Rà phạm vi sử dụng:** Người mang hợp lệ có thể khai thác địch Poison chết thông thường; nguồn Poison tự nhiên trong đội gồm Rogue và Plague Doctor.
- **Rà ngân sách chỉ số:** BỎ TOÀN BỘ CHỈ SỐ TĨNH. Lan Poison khi chết cùng phần trăm cho hành động kế tiếp tạo cơ chế. Không cần Attack thêm để lan Poison hoặc nối đòn phép. Chỉ số hiện tại: Không có; chỉ cơ chế.

### thunder-totem

**Cơ chế hiện hành:** [Thunder Totem](artifact-rework-1.3.0.vi.md#thunder-totem). Nội dung bên dưới ghi lại quy tắc cũ khi review.

**Artifact:** Thunder Totem

- **Mục đích:** Gây áp lực sét lặp lại không tốn MP từ người dùng phép hiện có, kể cả khi hành động của họ bị mất do stun.

- **Tương thích thực tế/bằng chứng:** Mage có G16 và Warlock G15 cơ bản, cùng trọng số tăng trưởng tương ứng 1.7, thực sự dùng sát thương phép. Ở cấp 38 Mage G145 và WarlockG144 (classes/growth-weights/level-growth). fire-pillar/lightning-storm của Mage có thể tiêu MP nhanh; lần phát này không tốn MP. src/engine/combat.ts chạy sát thương tự động Artifact hiện có tách khỏi hành động đã xếp hàng.

- **Tình huống:** Mage đánh Skeleton Guard không miễn nhiễm sét hoặc phòng thường nhiều địch trong khi giữ MP cho phòng sau. Ở lượt bị stun, lượt theo lịch của bản thân vẫn tồn tại theo đồng hồ CD Artifact đề xuất.

- **Lợi ích tăng thêm:** Mage38 có baseG145 cho sức tấn công 87 trong đòn sét 60%G trước giảm sát thương thông thường/kháng chủng tộc; MAG S(12,20) thêm 29 Magic Power thông thường cho người mang nhưng không đệ quy tăng hệ số kích hoạt dựa trên chỉ số cơ bản. CD2 giới hạn đầu ra lặp lại.

- **Khác biệt khi cạnh tranh ô trang bị:** Stormglass Orb chỉ nối thêm ngay sau đòn phép có trả MP; Totem không cần thi triển trả MP và không thể hướng mục tiêu ngẫu nhiên vào kẻ địch ưu tiên đã chọn.

- **Kết luận:** GIỮ. Nhắm ngẫu nhiên là đánh đổi quyền kiểm soát có chủ ý, không phải thêm xác suất kích hoạt; lọc khả năng nhắm mục tiêu và hiển thị miễn nhiễm sét thay vì hứa luôn gây 87 sát thương HP.

- **Kết luận sau rà soát:** GIỮ NGUYÊN. Độ phù hợp cụ thể và giới hạn ở trên hỗ trợ cơ chế hiện tại; điều này chưa xác lập cân bằng thông số cuối cùng.
- **Rà phạm vi sử dụng:** Chuyên pháp sư với nhiều class tự nhiên, gồm Mage/Warlock/Jester khi hành động thực tế hợp lệ; không khóa một class.
- **Rà ngân sách chỉ số:** GIỮ Magic làm nền pháp sư tự nhiên cho sát thương/hồi thường giữa các kích hoạt giới hạn. Giá trị hành động thường vẫn tính trong ngân sách; proc theo G cơ bản không tăng từ Magic thêm này. Không xóa các hạn chế phạm vi hiện có. Chỉ số hiện tại: MAG S(12,20).

### armor-of-wholeness

**Cơ chế hiện hành:** [Armor of Wholeness](artifact-rework-1.3.0.vi.md#armor-of-wholeness). Nội dung bên dưới ghi lại quy tắc cũ khi review.

**Artifact:** Armor of Wholeness

- **Mục đích:** Giữ nhân vật lai/tank nguyên vẹn qua đòn mở đầu, với chỉ số thường trực hỗn hợp thay vì lợi ích phụ thuộc bị thương.

- **Tương thích thực tế/bằng chứng:** Cross Slash của Paladin dùng Attack+Magic Power và có baseHP125/DEF10; Knight dùng Attack cùng HP/Defense cao (data/classes.json). Hỗ trợ giải trạng thái từ Purify hoặc Mass Heal của Acolyte có thể khôi phục điều kiện không có trạng thái bất lợi. Chỉ số đề xuất ở Paladin38: +8Attack/+17Defense/+108baseHP.

- **Tình huống:** Vào phòng sau nghỉ/hồi HP trên 75%HP; lớp bảo hộ sẵn sàng trước hành động trực tiếp tiếp theo của địch. Đội đang có trạng thái bất lợi hoặc đã bị thương nặng không nên trông đợi cơ chế đặc trưng này trước khi giải/hồi phục.

- **Lợi ích tăng thêm:** Lớp bảo hộ ngăn 25% một hành động trực tiếp hợp lệ của địch; hành động vốn làm mất 100HP trở thành 75 trước các lớp khác. Chỉ số hỗn hợp vẫn tồn tại khi điều kiện bảo hộ không đạt. CD3 ngăn làm mới liên tục.

- **Khác biệt khi cạnh tranh ô trang bị:** Leaden Mantle kích hoạt ở HP thấp với phạt hồi HP; Wholeness thưởng duy trì sức khỏe/không có trạng thái bất lợi và không đòi nhận sát thương trước. Heart of Stone cấp hấp thụ thay vì lớp bảo hộ theo phần trăm.

- **Kết luận:** GIỮ. Vai trò khỏe mạnh riêng biệt phù hợp cốt truyện chưa dùng/chưa mòn. Phần xem trước phải cho biết điều kiện ban đầu chưa đạt trên đội ít HP, thay vì quảng bá miễn phí chặn đòn đầu.

- **Kết luận sau rà soát:** GIỮ NGUYÊN. Độ phù hợp cụ thể và giới hạn ở trên hỗ trợ cơ chế hiện tại; điều này chưa xác lập cân bằng thông số cuối cùng.
- **Rà phạm vi sử dụng:** Không thấy yêu cầu chỉ một class trong điều kiện kích hoạt. Vẫn phải thỏa trạng thái chiến đấu, kẻ địch, tài nguyên và tương thích chỉ số đã nêu; không khẳng định mọi class có giá trị bằng nhau.
- **Rà ngân sách chỉ số:** GIỮ BA CHỈ SỐ. ATK/DEF/HP tạo bộ đấu sĩ có chủ đích: Attack cho hành động vật lý/lai thường, Defense và HP để sống sót và duy trì ward khi khỏe. Các phần cộng nhỏ chia chung ngân sách, không phải ba bộ chuyên chỉ số đầy đủ. Chỉ số hiện tại: ATK S(8,12); DEF D(8,14); HP S(40,16).

### bloodthirsty-blade

**Cơ chế hiện hành:** [Bloodthirsty Blade](artifact-rework-1.3.0.vi.md#bloodthirsty-blade). Nội dung bên dưới ghi lại quy tắc cũ khi review.

**Artifact:** Bloodthirsty Blade

- **Mục đích:** Bảo đảm hồi phục bản thân với lượng cố định cho người tấn công vật lý bị thương, chủ ý trả bằng sát thương Bleeding tương lai.

- **Tương thích thực tế/bằng chứng:** throwing-knives/shuriken-storm của Ninja có Bleeding thông thường 3 tick và có đòn vật lý; kẻ địch bộ xương miễn nhiễm bleeding không đủ điều kiện. Ninja38 có baseH514/A126 cho lượng hồi cam kết 51HP và 28Attack từ gói chỉ số. deep-wound của Viking không phải bleeding: không khẳng định riêng nó đủ để vận hành món này.

- **Tình huống:** Ninja thiếu ít nhất 51HP và lần áp Throwing Knives thông thường để lại beast sống sót với 3 tick; sau hành động thông thường, vật phẩm có thể tiêu một tick tương lai của toàn họ trạng thái và hồi 51. Lần áp Artifact Sharp Claw 2 tick đơn độc thường chỉ còn 1 tick sau đầu vòng đấu tiếp theo và không tạo khoảng thời lượng đã mô tả.

- **Lợi ích tăng thêm:** Hồi đúng 10%H nếu sau hồi phục thông thường sẵn có vẫn có thể nhận đầy đủ lượng cam kết; không có lợi ích một phần hoặc lãng phí thời lượng. Ở nhiều stack, tick hy sinh có thể tốn nhiều DPS của đội; chọn vì sống sót, không phải chắc chắn tăng tổng sát thương.

- **Khác biệt khi cạnh tranh ô trang bị:** Vampiric Fang hồi theo phần trăm sát thương trực tiếp tức thời; Red Ampoule tiêu một stack cho hit; Bloodthirsty tiêu thời lượng của toàn bộ stack đổi HP cố định và không bao giờ lấy tick cuối.

- **Kết luận:** GIỮ cơ chế đã sửa. Duy trì đúng thời điểm DoT đầu vòng đấu thực tế và điều kiện nguyên tử không lãng phí; UI phải giải thích rõ thời lượng/chi phí để người chơi có cơ sở chọn.

- **Kết luận sau rà soát:** GIỮ NGUYÊN. Độ phù hợp cụ thể và giới hạn ở trên hỗ trợ cơ chế hiện tại; điều này chưa xác lập cân bằng thông số cuối cùng.
- **Rà phạm vi sử dụng:** Nhiều người đánh vật lý khai thác được Bleeding do đội tạo, nhưng Ninja là class tự nhiên duy nhất cấp đúng trạng thái bleeding. Deep Wound của Viking là trạng thái khác, không thay thế được. Sharp Claw là đường Artifact tùy chọn. Phải hiển thị yêu cầu đội có Ninja hoặc nguồn Bleeding ngoài class; giữ quy tắc hồi trọn10%H và chi phí thời hạn ít nhất2 tick.
- **Rà ngân sách chỉ số:** GIỮ Attack làm nền người đánh vật lý đã định hình. Nó tăng hit thường và khả năng kết liễu thật giữa lợi ích hữu hạn/có điều kiện; không tăng proc được ghi rõ theo A/P cơ bản. Chỉ số hiện tại: ATK S(12,22).

### phantom-step

**Cơ chế hiện hành:** [Phantom Step](artifact-rework-1.3.0.vi.md#phantom-step). Nội dung bên dưới ghi lại quy tắc cũ khi review.

**Artifact:** Phantom Step

- **Mục đích:** Né khẩn cấp một hit bằng cơ chế tự vận hành, sau đó đánh trả; hữu ích mà không cần Artifact né đòn riêng.

- **Tương thích thực tế/bằng chứng:** Đòn đánh thường của địch và skill đơn mục tiêu như bite của Goblin và diseased-blade của Zombie Knight thực sự tồn tại. Afterimage của Ninja cung cấp né thông thường nhưng món này không cần nó. rollDodge trong src/engine/artifacts.ts cho thấy bản thân SPD không phải xác suất né.

- **Tình huống:** Mage mỏng manh hoặc Ninja tuyến trước lẽ ra trúng một đòn đơn mục tiêu có thể né. Kiểm tra trượt/né thông thường trước và không lãng phí Artifact này. Không giải quyết AoE của Dragon, DoT hay toàn bộ đòn nhiều hit.

- **Lợi ích tăng thêm:** Né một hit vốn sẽ trúng với CD3; sát thương trực tiếp thường sau đó có thể trả70%P. Mage38 P145 cho101.5 sức tấn công, Ninja38 P126 cho88.2 trước giảm sát thương. Món không còn cộng SPD.

- **Khác biệt khi cạnh tranh ô trang bị:** Featherweight Boots đánh đổi sức tấn công theo chênh lệch SPD thực tế và phạt khi chậm; Phantom bảo vệ trước hit thực sự sắp nhận và trả sát thương không so sánh Speed.

- **Kết luận:** GIỮ cơ chế đã sửa. Xác định chính xác debuff khi trúng gắn kèm so với hiệu ứng độc lập trong triển khai, ngăn kích hoạt kép từ né thông thường.

- **Kết luận sau rà soát:** GIỮ NGUYÊN. Độ phù hợp cụ thể và giới hạn ở trên hỗ trợ cơ chế hiện tại; điều này chưa xác lập cân bằng thông số cuối cùng.
- **Rà phạm vi sử dụng:** Không thấy yêu cầu chỉ một class trong điều kiện kích hoạt. Vẫn phải thỏa trạng thái chiến đấu, kẻ địch, tài nguyên và tương thích chỉ số đã nêu; không khẳng định mọi class có giá trị bằng nhau.
- **Rà ngân sách chỉ số:** BỎ TOÀN BỘ CHỈ SỐ TĨNH. Né chắc chắn một hit và trả đòn70%P đã có cả phòng thủ lẫn tấn công. SPD thêm là phần thưởng độc lập thứ ba, không cần cho cơ chế này. Chỉ số hiện tại: Không có; chỉ cơ chế.

### bundle-of-undelivered-letters

**Cơ chế hiện hành:** [Bundle of Undelivered Letters](artifact-rework-1.3.0.vi.md#bundle-of-undelivered-letters). Nội dung bên dưới ghi lại quy tắc cũ khi review.

**Artifact:** Bundle of Undelivered Letters

- **Mục đích:** Biến một hành động trấn an thực sự thành sự bình tĩnh vừa phải cho cả đội mà không tốn thêm hành động của đội.

- **Tương thích thực tế/bằng chứng:** Prayer của Acolyte trực tiếp giảm Fear một đồng đội; Rally của Knight trực tiếp giảm Fear mọi đồng đội và có ưu tiên isBuff20 (data/classes.json, thứ tự lượt hiệu dụng trong combat.ts). Paladin bỏ qua phạt Fear nhưng vẫn có thanh Fear; Knight/Acolyte trực tiếp mở điều kiện cho món trấn an chỉ cơ chế này.

- **Tình huống:** Trong trận dread-presence của Dark Knight hiện có hoặc sau Fear tích lũy theo vòng đấu, Prayer lên một đồng đội khác thực sự sợ hãi kích hoạt giảm thêm 6 cho mọi thành viên khác còn sống. Thi triển lên Fear bằng không không hợp lệ.

- **Lợi ích tăng thêm:** Đội bốn người nhận tối đa18 giảm Fear thêm cho ba người khác mỗiCD3, theo Fear thực của họ. Không cộng dự trữ MP thường trực.

- **Khác biệt khi cạnh tranh ô trang bị:** Signal Whistle biến trấn an thành cơ hội tăng sát thương cho người tấn công; Letters phân phối thêm sự trấn an. Pendant Common chỉ giảm Fear cao của chính mình với tổng ngân sách 15 mỗi phòng.

- **Kết luận:** GIỮ. Chủ đề thư từ/liên lạc trong đội được hỗ trợ bởi hành động trấn an thực sự đang có, không phải nhãn không gây sát thương chung chung.

- **Kết luận sau rà soát:** GIỮ NGUYÊN. Độ phù hợp cụ thể và giới hạn ở trên hỗ trợ cơ chế hiện tại; điều này chưa xác lập cân bằng thông số cuối cùng.
- **Rà phạm vi sử dụng:** Hai đường người mang lặp lại thật: Rally của Knight và Prayer của Acolyte; Paladin không cấp giảm Fear đồng đội.
- **Rà ngân sách chỉ số:** BỎ TOÀN BỘ CHỈ SỐ TĨNH. Lan giảm Fear thực cho đội là tiện ích. MP thêm cho người mang là dự trữ riêng, không nằm trong phép tính giảm Fear. Chỉ số hiện tại: Không có; chỉ cơ chế.

### torn-ritual-page

**Cơ chế hiện hành:** [Torn Ritual Page](artifact-rework-1.3.0.vi.md#torn-ritual-page). Nội dung bên dưới ghi lại quy tắc cũ khi review.

**Artifact:** Torn Ritual Page

- **Mục đích:** Chuyển thời lượng còn lại của trạng thái bất lợi thực sự được giải thành một phần MP đã trả của người giải, hỗ trợ thanh tẩy lâu dài.

- **Tương thích thực tế/bằng chứng:** Purify của Acolyte, xóa DoT có hại bằng Mass Heal và giải trạng thái thông thường bằng Total Plague của Plague Doctor đều là nguồn thật (data/classes.json). Ở cấp 38 Acolyte M264/G109; Purify R2 tốn 10. Spec chung giới hạn tổng hoàn/chuyển dựa trên chi phí ở 80% MP thực trả.

- **Tình huống:** Dùng Purify giải Poison II hoặc Webbed 3 tick từ Giant Spider thay vì chịu áp lực khống chế/DoT. Vật phẩm không kích hoạt Page; dùng skill phải thực sự xóa toàn bộ một trạng thái bất lợi.

- **Lợi ích tăng thêm:** Danh nghĩa 3ticks*2%*264=15.84MP bị giới hạn còn 8MP bởi trần 80% của chi phí thực 10. Giải trạng thái còn 1 tick cho 5.28 trước làm tròn/giới hạn. Gói MAG thêm 26G, hỗ trợ chính các phép hồi HP thực tế của Acolyte đó. Không phải khoản hoàn nhỏ kiểu cấp 1 ở dải Unique.

- **Khác biệt khi cạnh tranh ô trang bị:** Worn Chalk phục hồi khả năng sẵn sàng dùng skill của người nhận; Threshold Salt bảo vệ mọi đồng đội sau giải trạng thái; Page lấy lại MP người giải theo gánh nặng đã xóa.

- **Kết luận:** GIỮ. Xác định phạm vi ngân sách chi phí thực dùng chung và ảnh chụp thời lượng còn lại; món này có lý do cụ thể ở giữa game để chiếm một slot healer.

- **Kết luận sau rà soát:** MỞ LẠI — cần mở rộng phạm vi. Acolyte có Purify/Mass Heal lặp lại được; Plague Doctor chỉ có Total Plague là ultimate. Hướng trong phần rà phạm vi chưa phải cơ chế đã áp dụng.
- **Rà phạm vi sử dụng:** CẦN MỞ RỘNG. Acolyte có Purify/Mass Heal lặp lại được; Plague Doctor chỉ có Total Plague là ultimate.
- **Rà ngân sách chỉ số:** GIỮ Magic làm nền pháp sư tự nhiên cho sát thương/hồi thường giữa các kích hoạt giới hạn. Giá trị hành động thường vẫn tính trong ngân sách; proc theo G cơ bản không tăng từ Magic thêm này. Không xóa các hạn chế phạm vi hiện có. Chỉ số hiện tại: MAG S(14,24).

### guardians-scale

**Artifact:** Guardian's Scale

- **Mục đích:** Tăng độ bền phản ứng cho tank vật lý/phép sau vết thương trực tiếp thực sự, không phụ thuộc sở hữu skill nhận đòn thay.

- **Tương thích thực tế/bằng chứng:** Aggro cao của Knight và Defiance/Challenge của Paladin tạo áp lực bị nhắm mục tiêu thực sự. Ở cấp 38 Knight DEF75, H717 (classes, growth, party.ts); sát thương thông thường dùng mitigatedOffense trong resolver.ts với X40.

- **Tình huống:** Knight sống sót sau hành động trực tiếp mở đầu của Skeleton Guard hoặc Dark Knight; nhận Defense cho các hành động địch nối tiếp trước khi lượt người mang kế tiếp kết thúc. Không cứu ngược đòn đầu hoặc phản ứng với sát thương bị lá chắn hấp thụ hết và không mất HP.

- **Lợi ích tăng thêm:** D(14,26) thường trực thêm 30Defense; 35%baseDEF tạm thời thêm 26 nữa. Với Knight có cơ bản 75, cả hai đóng góp độ bền đáng kể, trong khi thưởng tạm thời cần thực sự bị thương và CD2.

- **Khác biệt khi cạnh tranh ô trang bị:** Worn Wooden Shield trực tiếp chặn một phần hit đơn mục tiêu, không buff Defense hoặc yêu cầu nhận thay; Scale cho Defense tạm thời sau khi thực mất HP trực tiếp. Armor Wholeness thay vào đó cần khỏe/không có trạng thái bất lợi trước khi trúng đòn.

- **Kết luận:** GIỮ. Đây là vai trò tank bị thương tổng quát, không phải đổi tên món nhận đòn thay; nêu rõ lá chắn tốt hơn có thể chặn điều kiện kích hoạt trong khi Defense thường trực vẫn có giá trị.

- **Kết luận sau rà soát:** GIỮ NGUYÊN. Độ phù hợp cụ thể và giới hạn ở trên hỗ trợ cơ chế hiện tại; điều này chưa xác lập cân bằng thông số cuối cùng.
- **Rà phạm vi sử dụng:** Không thấy yêu cầu chỉ một class trong điều kiện kích hoạt. Vẫn phải thỏa trạng thái chiến đấu, kẻ địch, tài nguyên và tương thích chỉ số đã nêu; không khẳng định mọi class có giá trị bằng nhau.
- **Rà ngân sách chỉ số:** GIỮ bộ phòng thủ hiện có cho sinh tồn thường giữa các lần bảo vệ có điều kiện. Iron Heel giữ đánh đổi chậm Speed có chủ đích; Guardian Ember cần sống khi nhận thay; bỏ Defense không sửa phụ thuộc nguồn lá chắn chưa chốt của Mirrored. Chỉ số hiện tại: DEF D(14,26).

### cracked-spiral-stone

**Artifact:** Cracked Spiral Stone

- **Mục đích:** Dùng phép có trả MP hiệu quả ngay đầu trận khi người thi triển còn dồi dào MP, giữ dự trữ xuyên suốt một tầng.

- **Tương thích thực tế/bằng chứng:** Fire Pillar14R1, Lightning Storm16R1, Frost Lance15R1 của Mage và Doom20R1 của Warlock là phép thực sự tốn MP. Ở cấp 38 Mage baseM305 cộng 79MP đề xuất nên ngưỡng 70% mức tối đa hiện tại cao; trang bị không hồi đầy MP hiện tại.

- **Tình huống:** Sau nghỉ hoặc hồi phục thực sự, dùng phép mở đầu tốn kém trước guard hay phòng đông địch, giữ thêm MP cho hành động sau. Người dùng phép đã cạn có thể cần nghỉ trước khi chế độ MP cao có tác dụng.

- **Lợi ích tăng thêm:** Chi phí R1 14/16/15 thành ceil(65%)=10/11/10, tiết kiệm 4+5+5=14 qua ba lần hợp lệ; mở rộng lượng MP thường trực là độc lập. Giá trị thực cuối phụ thuộc rank và giảm giá khác.

- **Khác biệt khi cạnh tranh ô trang bị:** Famine Cup giảm chi phí phép ở MP thấp lặp lại nhưng cấm bổ sung bằng potion; Spiral hỗ trợ mở đầu MP cao với ba lần mỗi phòng và không có curse.

- **Kết luận:** GIỮ. Giải thích ngưỡng MP cao dùng mức tối đa hiện tại bao gồm gói chỉ số mới; không hứa kích hoạt tức thì khi trang bị lúc đã cạn MP.

- **Kết luận sau rà soát:** GIỮ NGUYÊN. Độ phù hợp cụ thể và giới hạn ở trên hỗ trợ cơ chế hiện tại; điều này chưa xác lập cân bằng thông số cuối cùng.
- **Rà phạm vi sử dụng:** Không thấy yêu cầu chỉ một class trong điều kiện kích hoạt. Vẫn phải thỏa trạng thái chiến đấu, kẻ địch, tài nguyên và tương thích chỉ số đã nêu; không khẳng định mọi class có giá trị bằng nhau.
- **Rà ngân sách chỉ số:** GIỮ MP. Dự trữ đầy lớn hơn hỗ trợ nhiều phép tốn MP trước khi xuống dưới ngưỡng giảm giá70%MP; đổi MP tối đa không hồi MP hiện tại. Chỉ số hiện tại: MP S(30,26).

### waystone-shard

**Cơ chế hiện hành:** [Waystone Shard](artifact-rework-1.3.0.vi.md#waystone-shard). Nội dung bên dưới ghi lại quy tắc cũ khi review.

**Artifact:** Waystone Shard

- **Mục đích:** Mang chìa khóa thực sự có điều kiện cho kết thúc thoát đi, đồng thời thêm chút bình tĩnh/lá chắn khẩn cấp trong hành trình.

- **Tương thích thực tế/bằng chứng:** hasLeaveEscapeArtifactEquipped trong src/data/endings.ts đọc cờ escapesLeaveAmbush; xử lý leave trong game.ts chọn leaveEscaped hoặc leaveAmbushed. data/artifacts.json giới hạn nguồn từ Boss/Blood Altar có trả giá. Ngưỡng Fear và lượng tăng theo vòng đấu/đòn đánh là thật (survival.ts, balance-config.json).

- **Tình huống:** Nhân vật không miễn nhiễm Fear tiến gần Panicked70 trong trận guard; một lần tăng Fear từ địch thực sự kích hoạt giảm 15 và lá chắn 12%H một lần. Về sau, danh tính món đang mang có thể ảnh hưởng kết thúc Leave, độc lập với lần kích hoạt chiến đấu ấy.

- **Lợi ích tăng thêm:** Acolyte38 H530 nhận 64 lá chắn và giảm 15Fear, bên cạnh 74maxHP từ S(30,14). Điều kiện mở kết cục cốt truyện là một giá trị cụ thể riêng biệt; so sánh DPS không thể hiện điều đó.

- **Khác biệt khi cạnh tranh ô trang bị:** Unbroken Seal tập trung bảo vệ Fear/trạng thái địch mạnh hơn và lặp lại; Waystone là quyền tiếp cận kết thúc với nguồn bị giới hạn cộng một phản ứng khẩn cấp.

- **Kết luận:** GIỮ ràng buộc người dùng/cốt truyện. Không đổi điều kiện thoát thành yêu cầu người mang còn sống nếu chưa được cho phép riêng: endings.ts hiện quét ID trang bị toàn đội mà không lọc isAlive.

- **Kết luận sau rà soát:** GIỮ NGUYÊN. Độ phù hợp cụ thể và giới hạn ở trên hỗ trợ cơ chế hiện tại; điều này chưa xác lập cân bằng thông số cuối cùng.
- **Rà phạm vi sử dụng:** Không thấy yêu cầu chỉ một class trong điều kiện kích hoạt. Vẫn phải thỏa trạng thái chiến đấu, kẻ địch, tài nguyên và tương thích chỉ số đã nêu; không khẳng định mọi class có giá trị bằng nhau.
- **Rà ngân sách chỉ số:** GIỮ bộ phòng thủ hiện có cho sinh tồn thường giữa các lần bảo vệ có điều kiện. Iron Heel giữ đánh đổi chậm Speed có chủ đích; Guardian Ember cần sống khi nhận thay; bỏ Defense không sửa phụ thuộc nguồn lá chắn chưa chốt của Mirrored. Chỉ số hiện tại: HP S(30,14).

### torn-lock-plate

**Cơ chế hiện hành:** [Torn Lock-Plate](artifact-rework-1.3.0.vi.md#torn-lock-plate). Nội dung bên dưới ghi lại quy tắc cũ khi review.

**Artifact:** Torn Lock-Plate

- **Mục đích:** Cho người đứng tuyến trước đang chịu trạng thái bất lợi thêm một lần thanh tẩy và lá chắn khi đội thực sự dùng skill thanh tẩy cho họ.

- **Tương thích thực tế/bằng chứng:** Purify của Acolyte xóa trạng thái có hại đầu tiên; Mass Heal xóa các DoT có hại (data/classes.json). Giant Spider có thể kết hợp Webbed và Poison II; acid-spit của Slime có thể gây acid-burn cùng corroded trong một hành động (data/monster-skills.json).

- **Tình huống:** Một Knight chịu Acid Burn+Corroded được Purify thanh tẩy một lần; Lock-Plate xóa trạng thái có hại lâu nhất còn lại và tạo lá chắn. Nếu ban đầu chỉ có một trạng thái, lá chắn vẫn có giá trị.

- **Lợi ích tăng thêm:** Knight cấp38 H717 nhận86 lá chắn, còn D(10,18) cộng21 Defense. Món này có thể tiết kiệm thêm một hành động/MP thanh tẩy trong trận có nhiều trạng thái bất lợi; CD3 và yêu cầu thực sự xóa trạng thái ngăn việc dùng skill rỗng để tạo lá chắn.

- **Khác biệt khi cạnh tranh ô trang bị:** Surgeon Ledger tăng cường hành động hồi HP+thanh tẩy của healer; Lock-Plate thuộc về người nhận đang bị ảnh hưởng và cần đồng đội thanh tẩy. Threshold Salt chia các lá chắn nhỏ hơn cho toàn đội.

- **Kết luận:** GIỮ. Chủ đề khóa/ấn bị phá phù hợp với việc gỡ thêm một trạng thái bất lợi; cần phân biệt rõ thanh tẩy bằng skill với dùng item và việc xóa trạng thái thứ cấp không tạo chuỗi kích hoạt tiếp.

- **Kết luận sau rà soát:** GIỮ. Độ phù hợp cụ thể và các giới hạn trên hỗ trợ cơ chế hiện tại; điều này chưa xác lập mức cân bằng số liệu cuối cùng.
- **Rà phạm vi sử dụng:** Mọi người mang có thể nhận tẩy thực bằng skill, nhưng cần nguồn tẩy trong đội; không quảng bá tự hoạt động.
- **Rà ngân sách chỉ số:** GIỮ nền độ bền vừa phải hỗ trợ vai trò sinh tồn/bảo vệ giữa lợi ích có điều kiện hoặc hữu hạn. Nó tăng khả năng sống thực, không tăng độ lớn proc theo H/A/P cơ bản. Chỉ số hiện tại: DEF D(10,18).

### worn-chalk-stub

**Cơ chế hiện hành:** [Worn Chalk Stub](artifact-rework-1.3.0.vi.md#worn-chalk-stub). Nội dung bên dưới ghi lại quy tắc cũ khi review.

**Artifact:** Worn Chalk Stub

- **Mục đích:** Khôi phục nhịp sử dụng skill thực tế của đồng đội được thanh tẩy, để việc xóa debuff cũng giúp họ sớm có lần thi triển hữu ích tiếp theo.

- **Tương thích thực tế/bằng chứng:** Purify9R1/CD1 và Mass Heal10/CD2 của Acolyte thực sự thanh tẩy; Mage được thanh tẩy có thể đang chờ Lightning Storm CD3 hoặc Frost Lance CD3. src/engine/combat.ts652 giảm cooldown mọi skill nhân vật ở CUỐI VÒNG ĐẤU.

- **Tình huống:** Sau khi Mage dùng phép CD3 rồi được Acolyte thanh tẩy, giảm thời gian còn lại3→2 trước bước cuối vòng2→1 sẽ đẩy thời điểm dùng lại sớm hơn một vòng. Giảm1→0 tại thời điểm này không có lợi ích đó: bộ đếm tự nhiên vốn đã về0 trước giai đoạn ra lệnh tiếp theo.

- **Lợi ích tăng thêm:** Một lần giảm có ý nghĩa có thể đưa Lightning Storm/Frost Lance thực tế hoặc skill CD dài khác trở lại sớm hơn một giai đoạn ra lệnh. MAG S(12,20) cộng22G cho Acolyte cấp38 để hồi HP, độc lập với hiệu ứng kích hoạt.

- **Khác biệt khi cạnh tranh ô trang bị:** Torn Ritual Page hoàn MP cho người thanh tẩy. Chalk nhắm tới cooldown tương lai của người nhận và phải chứng minh được lợi ích nhịp hành động thực sự thay vì chỉ ghi nhận một lần giảm số.

- **Kết luận:** SỬA: lọc ứng viên theo việc có cải thiện thời điểm được chọn skill hợp lệ tiếp theo sau bước đếm ngược tự nhiên đã lên lịch hay không (thông thường cần thời gian còn lại>=2 tại thời điểm sau hành động này), sau đó chọn cooldown có ý nghĩa dài nhất rồi thứ tự slot. Không có ứng viên có ý nghĩa -> không kích hoạt/không bắt đầu CD. Agent chính đã đồng ý tiêu chí này.

- **Kết luận sau rà soát:** MỞ LẠI — cần mở rộng phạm vi. Người mang có skill tẩy lặp lại thực tế chủ yếu là Acolyte; Doctor chỉ đủ điều kiện bằng ultimate. Hướng trong phần rà phạm vi chưa phải cơ chế đã áp dụng.
- **Cơ chế hiện tại:** Sau khi người mang xóa một trạng thái có hại khỏi thành viên đội bằng skill thông thường, giảm1 cooldown không phải ultimate đang hoạt động dài nhất của người nhận.
- **Rà phạm vi sử dụng:** CẦN MỞ RỘNG. Người mang có skill tẩy lặp lại thực tế chủ yếu là Acolyte; Doctor chỉ đủ điều kiện bằng ultimate.
- **Rà ngân sách chỉ số:** GIỮ Magic làm nền pháp sư tự nhiên cho sát thương/hồi thường giữa các kích hoạt giới hạn. Giá trị hành động thường vẫn tính trong ngân sách; proc theo G cơ bản không tăng từ Magic thêm này. Không xóa các hạn chế phạm vi hiện có. Chỉ số hiện tại: MAG S(12,20).

### censer-of-ash

**Artifact:** Censer of Ash

- **Mục đích:** Tăng sức mạnh phép của một caster thực sự khi đánh mục tiêu đã có nhiều loại trạng thái bất lợi khác nhau, khuyến khích phối hợp chuẩn bị.

- **Tương thích thực tế/bằng chứng:** Hex của Warlock áp dụng chắc chắn Hexed3; Spreading Toxic Fog của Plague Doctor có thể thêm Poison+Weakened và Contagion thêm các trạng thái khác; passive Arcane Shred của Mage thêm Shredded sau đòn đánh (data/classes.json). Đây là các họ trạng thái khác nhau, không phải các cấp trùng nhau. ctx.isMagic xác định đòn phép, thay vì loại nguyên tố.

- **Tình huống:** Mage hoặc Warlock đánh guard sau khi Hexed/Poison/Weakened thông thường đã được áp dụng. Sét lấy chỉ số A của Viking không tự động là phép và không phải ví dụ tương thích. Mục tiêu miễn nhiễm Poison/Bleeding cần những trạng thái bất lợi hợp lệ khác.

- **Lợi ích tăng thêm:** Một/hai/ba họ trạng thái cộng15/30/45% sát thương phép trực tiếp cho một mục tiêu/hành động được chọn, tối đa3 lần/phòng. Mage cấp38 G145 còn nhận41G từ S(16,28). Các debuff mới áp dụng sau đòn đánh của chính hành động hiện tại không làm tăng số lượng đã chụp trước đòn đầu của hành động đó.

- **Khác biệt khi cạnh tranh ô trang bị:** Resonant Fork chuẩn bị một hành động phép về sau sau sát thương diện rộng; Censer đếm độ đa dạng họ trạng thái đang tồn tại. Stormglass tạo một đòn sét kết thúc chuỗi thay vì nhân sức mạnh hành động gốc.

- **Kết luận:** GIỮ. Khả năng tạo trạng thái thực tế rõ ràng trong đội caster/debuffer; hiển thị số họ và giới hạn để người chơi không nhầm ba cấp Poison là ba điều kiện.

- **Kết luận sau rà soát:** GIỮ. Độ phù hợp cụ thể và các giới hạn trên hỗ trợ cơ chế hiện tại; điều này chưa xác lập mức cân bằng số liệu cuối cùng.
- **Rà phạm vi sử dụng:** Chuyên pháp sư với nhiều class tự nhiên, gồm Mage/Warlock/Jester khi hành động thực tế hợp lệ; không khóa một class.
- **Rà ngân sách chỉ số:** GIỮ Magic làm nền pháp sư tự nhiên cho sát thương/hồi thường giữa các kích hoạt giới hạn. Giá trị hành động thường vẫn tính trong ngân sách; proc theo G cơ bản không tăng từ Magic thêm này. Không xóa các hạn chế phạm vi hiện có. Chỉ số hiện tại: MAG S(16,28).

### signal-whistle

**Artifact:** Signal Whistle

- **Mục đích:** Chuyển sự trấn an thực tế thành đòn đánh tiếp theo hữu ích từ đồng đội, không để thứ tự đội đưa buff cho healer không tấn công.

- **Tương thích thực tế/bằng chứng:** Rally của Knight có độ ưu tiên isBuff+20; Prayer của Acolyte có SPD9 và không có độ ưu tiên đó, nên thường hành động sau RogueSPD20. Purify trong data/classes.json có nhánh gây sát thương địch và nhánh thanh tẩy đồng minh, do đó cần kiểm tra mục tiêu/hiệu ứng đã xử lý thay vì chỉ nhìn sự có mặt của sát thương ở cấp khai báo ngoài cùng.

- **Tình huống:** Rally có thể tăng sức mạnh đòn Rogue đã xếp hàng nhưng chưa thực hiện ngay trong vòng đó; Prayer dùng sau khi Rogue đã hành động vẫn nên chuẩn bị cho đòn đánh của họ ở vòng sau. Người nhận chỉ hồi HP được chọn theo vị trí đầu đội sẽ lãng phí hiệu ứng đặc trưng.

- **Lợi ích tăng thêm:** Đòn đánh hữu ích nhận thêm30% sát thương trực tiếp thông thường cho toàn hành động, với CD3; SPD3 vô điều kiện giúp nhân vật hỗ trợ hành động sớm hơn. Không nên cấp buff/tiêu CD nếu không có người nhận tương thích thực sự được giảm Fear.

- **Khác biệt khi cạnh tranh ô trang bị:** Letters phân phối lại lượng giảm Fear; Dead King Standard tạo cửa sổ sát thương toàn đội sau nhận đòn thay. Whistle nhắm vào một người tấn công thực sự được trấn an, không sao chép hiệu ứng toàn đội.

- **Kết luận:** SỬA theo điều chỉnh của agent chính: trong số các đồng đội KHÁC thực sự được giảm Fear, ưu tiên hành động trực tiếp gây sát thương đã xếp hàng nhưng chưa thực hiện, nếu không có thì cho phép người tấn công đã hành động. Chọn chỉ số tấn công phù hợp cao nhất của hành động xếp hàng, rồi thứ tự đội; loại các nhánh chỉ hồi HP/hỗ trợ. Giữ tới hành động gây mất HP tiếp theo, hết hạn trong2 lượt theo lịch tiếp theo của người nhận. Không có người nhận -> không CD.

- **Kết luận sau rà soát:** ĐÃ SỬA / LÀM RÕ. Chọn người tấn công đã xếp hành động và thực sự được giảm Fear thay vì vị trí đầu đội; hỗ trợ Prayer hành động muộn bằng phương án chọn người tấn công đã hành động và thời hạn hai lượt của người nhận.
- **Cơ chế hiện tại:** Sau khi người mang thực sự giảm Fear của các thành viên khác bằng skill thông thường, truyền cảm hứng cho một người trong số đó đã xếp skill thông thường trực tiếp gây sát thương ở vòng này: hành động trực tiếp gây sát thương tiếp theo của họ nhận +30% sát thương.
- **Rà phạm vi sử dụng:** Hai đường người mang lặp lại thật: Rally của Knight và Prayer của Acolyte; Paladin không cấp giảm Fear đồng đội.
- **Rà ngân sách chỉ số:** GIỮ SPD+3. Hỗ trợ hành động sớm có thể giúp đồng đội được khích lệ đánh ngay cùng vòng; phương án cho người đã hành động giảm thất bại nhưng không xóa lợi ích chủ động này. Chỉ số hiện tại: SPD +3.

### threshold-salt-pouch

**Cơ chế hiện hành:** [Threshold Salt Pouch](artifact-rework-1.3.0.vi.md#threshold-salt-pouch). Nội dung bên dưới ghi lại quy tắc cũ khi review.

**Artifact:** Threshold Salt Pouch

- **Mục đích:** Biến một lần thanh tẩy thực sự thành bảo vệ nhỏ hơn trên toàn đội, hữu ích nhất trước trận có nhiều trạng thái bất lợi lan rộng.

- **Tương thích thực tế/bằng chứng:** Purify/Mass Heal của Acolyte và Total Plague của Plague Doctor có hiệu ứng thanh tẩy thực tế. Web Barrage+Venom Bite của Giant Spider và Fire Breath của Dragon là ví dụ mối đe dọa lan rộng có thật. Lá chắn đề xuất là cơ chế mới, không phải hiệu ứng ngầm đã có trong buff Defense hiện tại của class.

- **Tình huống:** Thanh tẩy một debuff thực sự khi đánh Giant Spider; mọi thành viên đội còn sống nhận lá chắn trước các đòn/tick về sau. Một lần thi triển xóa nhiều DoT vẫn chỉ tạo một đợt hiệu ứng.

- **Lợi ích tăng thêm:** Với HP cơ bản Knight717/Mage437/Rogue614/Acolyte530 tại cấp38, lá chắn danh nghĩa là50/31/43/37: tổng161 trước giới hạn/lãng phí từng người, hai lần/phòng. Đây là bảo vệ phân tán thực sự, không phải161 hồi HP trên một người.

- **Khác biệt khi cạnh tranh ô trang bị:** Torn Lock-Plate cho người mang thêm một lần thanh tẩy và lá chắn cá nhân lớn hơn; Tethered Needle chuyển lượng hồi thực tế của một người nhận thành lá chắn. Salt bảo vệ toàn đội từ thanh tẩy.

- **Kết luận:** GIỮ. Tên muối bảo hộ/ngưỡng cửa phù hợp với thanh tẩy mang tính bảo vệ, và hiệu ứng chỉ được bảo đảm cho người còn chỗ nhận lá chắn.

- **Kết luận sau rà soát:** MỞ LẠI — cần mở rộng phạm vi. Người mang có skill tẩy lặp lại thực tế chủ yếu là Acolyte; Doctor chỉ đủ điều kiện bằng ultimate. Hướng trong phần rà phạm vi chưa phải cơ chế đã áp dụng.
- **Rà phạm vi sử dụng:** CẦN MỞ RỘNG. Người mang có skill tẩy lặp lại thực tế chủ yếu là Acolyte; Doctor chỉ đủ điều kiện bằng ultimate.
- **Rà ngân sách chỉ số:** GIỮ nền độ bền vừa phải hỗ trợ vai trò sinh tồn/bảo vệ giữa lợi ích có điều kiện hoặc hữu hạn. Nó tăng khả năng sống thực, không tăng độ lớn proc theo H/A/P cơ bản. Chỉ số hiện tại: DEF D(10,18).

### ossuary-lantern

**Cơ chế hiện hành:** [Ossuary Lantern](artifact-rework-1.3.0.vi.md#ossuary-lantern). Nội dung bên dưới ghi lại quy tắc cũ khi review.

**Artifact:** Ossuary Lantern

- **Mục đích:** Cho thành viên hệ phép biến một mạng hạ gục mục tiêu chịu trạng thái bất lợi của đồng đội thành áp lực tức thì lên kẻ địch khác.

- **Tương thích thực tế/bằng chứng:** Poison Bomb/Poison Coat của Rogue và Throwing Knives/Shuriken Storm của Ninja cung cấp trạng thái bất lợi thật; Mage có G cơ bản cao145 tại cấp38. Trong data/monster-races.json, địch dạng xương miễn nhiễm Bleeding, kháng Poison khác nhau, và các nhóm địch thông thường/quái phụ của guard thực sự tồn tại.

- **Tình huống:** Mage mang Lantern khi Rogue gây Poison lên nhóm Goblin; khi hành động đội thông thường hoặc DoT thông thường đủ điều kiện giết một Goblin chịu trạng thái bất lợi, đèn đánh một kẻ còn sống khác. Trận có quái phụ của Lich cũng có thể cung cấp mục tiêu thứ cấp.

- **Lợi ích tăng thêm:** Mage cấp38 có87 chỉ số tấn công phép (60%G) mỗi lần kích hoạt hợp lệ, tối đa2/phòng, cộng35G cơ bản từ S(14,24). Sát thương vẫn bị giảm trừ; không bảo đảm mất87HP. Không có mục tiêu thứ cấp thì không kích hoạt.

- **Khác biệt khi cạnh tranh ô trang bị:** Serpent Ring chuyển Poison và buff hành động tiếp theo của người mang. Lantern trả lợi ích sát thương phép ngay khi mục tiêu chịu trạng thái bất lợi chết, có thể dùng chuẩn bị trạng thái của đội thay vì yêu cầu người mang sở hữu trạng thái.

- **Kết luận:** GIỮ với thông tin tương thích rõ về người mang hệ phép/đội gây trạng thái bất lợi. Không trang bị cho Ninja/Rogue G0 rồi kỳ vọng hiệu ứng tăng theo Bleeding của họ; Attack thuần của họ không cấp sức mạnh cho món này.

- **Kết luận sau rà soát:** GIỮ. Độ phù hợp cụ thể và các giới hạn trên hỗ trợ cơ chế hiện tại; điều này chưa xác lập mức cân bằng số liệu cuối cùng.
- **Rà phạm vi sử dụng:** Chuyên pháp sư với nhiều class tự nhiên, gồm Mage/Warlock/Jester khi hành động thực tế hợp lệ; không khóa một class.
- **Rà ngân sách chỉ số:** GIỮ Magic làm nền pháp sư tự nhiên cho sát thương/hồi thường giữa các kích hoạt giới hạn. Giá trị hành động thường vẫn tính trong ngân sách; proc theo G cơ bản không tăng từ Magic thêm này. Không xóa các hạn chế phạm vi hiện có. Chỉ số hiện tại: MAG S(14,24).

### red-glass-ampoule

**Cơ chế hiện hành:** [Red Glass Ampoule](artifact-rework-1.3.0.vi.md#red-glass-ampoule). Nội dung bên dưới ghi lại quy tắc cũ khi review.

**Artifact:** Red Glass Ampoule

- **Mục đích:** Chỉ tiêu một stack Bleeding đã có khi nó thực sự tạo mốc kết liễu cụ thể cho đòn trực tiếp.

- **Tương thích thực tế/bằng chứng:** Throwing Knives/Death Mark của Ninja và Bleeding từ đồng đội là nguồn thực tế; Flurry Assault của Rogue có3 hiệu ứng sát thương, nên chỉ tăng đòn đầu không tương đương50% toàn hành động. Giá trị tick Bleeding tăng theo maxHP mục tiêu và số stack trong tickCategoryUnconditionally của resolver.ts.

- **Tình huống:** Quy tắc tự động hiện tại có thể hy sinh một stack tạo tick cho đòn đầu nhỏ hoặc đòn vốn đã kết liễu. Cùng kết quả tính đòn40 trên mục tiêu còn60HP có thể thực sự kết liễu nhờ+50%;40 trên30 không cần trợ giúp,40 trên90 vẫn không kết liễu được.

- **Lợi ích tăng thêm:** Cơ chế kết liễu đề xuất bảo vệ mốc thanh HP thực tế và tránh tiêu tài nguyên khi không có kết quả tăng thêm. Phần thêm50% áp dụng cho đòn đã tính theo giới hạn/giảm trừ thực tế, không roll crit/dao động lại; sát thương tương lai của các stack còn lại chỉ được chủ động đánh đổi khi thanh HP bị kết thúc.

- **Khác biệt khi cạnh tranh ô trang bị:** Hunter Tally bỏ qua Defense trên mục tiêu HP thấp nói chung cho toàn hành động; Ampoule dùng một stack vết thương để đạt mốc kết liễu ngay cùng đòn. Bloodthirsty tiêu thời lượng để người mang sống sót.

- **Kết luận:** SỬA, agent chính đã chấp nhận: chỉ kích hoạt khi đòn đã roll thông thường chưa kết liễu nhưng+50% sau giới hạn có thể kết thúc thanh HP hiện tại. Các trường hợp vốn đã kết liễu, vẫn không kết liễu, miễn nhiễm hoặc chỉ đánh lá chắn không tiêu stack hay lượt dùng. Chụp hệ số theo stack gốc trước khi tiêu nguyên tử. Thanh boss chưa phải thanh cuối không được tính là địch chết cho các bộ lắng nghe khác.

- **Kết luận sau rà soát:** ĐÃ SỬA / LÀM RÕ. Chỉ tiêu một stack khi cùng đòn đã tính chuyển từ chưa kết liễu sang kết thúc thanh HP hiện tại; không lãng phí cho đòn nhỏ, vốn đã kết liễu hoặc vẫn không kết liễu.
- **Cơ chế hiện tại:** Khi đánh trực tiếp địch có Bleeding, tiêu1 stack Bleeding để nhận +50% sát thương chỉ khi cùng đòn đó vốn sẽ để thanh HP hiện tại trên không nhưng đòn tăng cường sẽ kết thúc thanh đó.
- **Rà phạm vi sử dụng:** Người đánh trực tiếp phù hợp có thể kết liễu mục tiêu Bleeding sẵn, nhưng nguồn Bleeding tự nhiên chỉ có Ninja. Giữ kết liễu tiêu stack đã chốt; hiển thị yêu cầu Ninja/nguồn ngoài thay vì nói người mang tự tạo điều kiện.
- **Rà ngân sách chỉ số:** BỎ TOÀN BỘ CHỈ SỐ TĨNH. Kết liễu hợp lệ chắc chắn đã tạo lý do chọn; ATK thêm khiến người kết liễu phép không tận dụng hết chỉ số không cần thiết. Bỏ ATK làm đổi sát thương hit thường và cửa sổ kết liễu tương ứng, không đổi quy tắc tiêu stack đã chốt. Chỉ số hiện tại: Không có; chỉ cơ chế.

### pallbearers-chain

**Cơ chế hiện hành:** [Pallbearer's Chain](artifact-rework-1.3.0.vi.md#pallbearers-chain). Nội dung bên dưới ghi lại quy tắc cũ khi review.

**Artifact:** Pallbearer's Chain

- **Mục đích:** Hồi HP cho đồng đội nguy cấp được che chở qua nhận đòn thay, đồng thời giúp người bảo vệ bền bỉ.

- **Tương thích thực tế/bằng chứng:** Interpose và Watchful của Knight là cơ chế nhận đòn thay thực tế của class; Guardian's Unburnt Ember cung cấp đường tự động mới được đề xuất. Guardian Angel của Paladin ngăn chết nhưng không phải skill nhận đòn thay (data/classes.json, interception.ts).

- **Tình huống:** Mage bị thương bị Goblin tận dụng cơ hội nhắm đánh, được Interpose của Knight che chở. Knight nhận sát thương; Mage vẫn đang thiếu HP nhận hồi phục. Bảo vệ chủ động một đồng đội đầy HP không tạo hồi phục hiệu quả và không nên tiêu CD.

- **Lợi ích tăng thêm:** Mage cấp38 H437 nhận52HP; Rogue cấp38 H614 nhận74, tính theo người nhận chứ không phải người bảo vệ. Knight bảo vệ còn nhận28 Defense và86 HP cơ bản từ gói chỉ số. CD3 ngăn mỗi hành động nhận đòn thay đều lập tức hồi HP.

- **Khác biệt khi cạnh tranh ô trang bị:** Guardian Ember hồi HP cho người mang và cung cấp bảo vệ; Pallbearer hồi cho đồng đội được che chở. Warden Key giảm đòn thực sự nhận. Đây là phân biệt người hưởng lợi, không phải đổi số cho cùng cơ chế.

- **Kết luận:** GIỮ. Xử lý nhận đòn thay nhờ Artifact là đổi mục tiêu của hành động thù địch gốc, để các lợi ích nhận đòn thay hiện có quan sát được; hồi HP sinh ra là hiệu ứng kết thúc chuỗi, không kích hoạt đệ quy.

- **Kết luận sau rà soát:** MỞ LẠI — cần mở rộng phạm vi. Nhận đòn thay tự nhiên chỉ có Knight; hiệu ứng hồi HP không tự tạo điều kiện bảo vệ. Hướng trong phần rà phạm vi chưa phải cơ chế đã áp dụng.
- **Rà phạm vi sử dụng:** CẦN MỞ RỘNG. Nhận đòn thay tự nhiên chỉ có Knight; hiệu ứng hồi HP không tự tạo điều kiện bảo vệ.
- **Rà ngân sách chỉ số:** GIỮ bộ độ bền bảo vệ: vai trò nhận thay hiện tại cần sống qua sát thương chuyển hướng. Thiết kế mở phạm vi riêng vẫn chưa chốt; xóa chỉ số không thay thế sửa hạn chế đó. Chỉ số hiện tại: DEF D(14,24); HP S(35,12).

### hourkeepers-eye

**Artifact:** Hourkeeper's Eye

- **Mục đích:** Người tấn công chậm tạo cửa sổ để các thành viên còn lại tận dụng ở vòng tiếp theo.

- **Tương thích thực tế/bằng chứng:** Paladin SPD cơ bản5, Cross Slash ở chế độ vật lý của hành động lai và kênh phép Vigil là đòn đánh thực tế; Không còn cộng SPD, SPD cơ bản5 vẫn chậm hơn GiantSpider14/Goblin16. Breach của Knight có+15 ưu tiên lượt và có thể làm mất điều kiện dù SPD hiển thị thấp, nên không quảng bá Breach là cách chuẩn bị tốt nhất.

- **Tình huống:** Paladin đánh Giant Spider sau khi nó đã hành động; trạng thái dễ tổn thương kéo dài qua vòng tiếp theo, cho RogueSPD20 hoặc MageSPD10 tận dụng ngay cả khi họ đã hành động trong vòng chuẩn bị.

- **Lợi ích tăng thêm:** Hành động trực tiếp sau đó chịu tác động nhận tăng25% trong cửa sổ, CD2; nhiều đòn đội có thể hưởng. Chỉ giữ Attack S(8,14), không cộng SPD thường trực.

- **Khác biệt khi cạnh tranh ô trang bị:** Second-Hand Dial chỉ tăng cường người mang và so SPD hiện tại/kẻ tấn công trước đó. Eye dùng thứ tự đã hành động thực tế để lợi cho đội. Resonance chỉ cho phép và bị tiêu bởi một hành động về sau.

- **Kết luận:** GIỮ. Giữ thời lượng qua vòng TIẾP THEO, nếu không điều kiện nhân vật chậm sẽ không để lại hành động đồng đội nào tận dụng. UI nên hiển thị trạng thái đã hành động thực tế thay vì suy ra từ SPD.

- **Kết luận sau rà soát:** GIỮ. Độ phù hợp cụ thể và các giới hạn trên hỗ trợ cơ chế hiện tại; điều này chưa xác lập mức cân bằng số liệu cuối cùng.
- **Rà phạm vi sử dụng:** Không thấy yêu cầu chỉ một class trong điều kiện kích hoạt. Vẫn phải thỏa trạng thái chiến đấu, kẻ địch, tài nguyên và tương thích chỉ số đã nêu; không khẳng định mọi class có giá trị bằng nhau.
- **Rà ngân sách chỉ số:** GỌN LẠI. Bỏ SPD+2 có thể đi ngược việc hành động sau địch; giữ Attack vừa phải cho vai trò người đánh chậm đã định hình. Chỉ số hiện tại: ATK S(8,14).

### surgeons-ledger

**Artifact:** Surgeon's Ledger

- **Mục đích:** Cho healer thực sự hồi thêm HP và xóa trạng thái bất lợi trong cùng hành động hồi HP có giá trị.

- **Tương thích thực tế/bằng chứng:** Healing Draught của Plague Doctor hồi HP nhưng không thanh tẩy trực tiếp; Heal của Acolyte thêm Consoled nhưng cũng không thanh tẩy. Cả hai có hồi HP thông thường isMagic và tốn MP dương; Devotion của Acolyte tăng lượng hồi (classes.json, resolver.ts326).

- **Tình huống:** Poison Bite hoặc Acid Spit vừa gây thương tích vừa gây trạng thái bất lợi cho đồng đội. Healing Draught/Heal vốn đã hữu ích; Ledger thêm thanh tẩy mà không phải lãng phí một hành động hồi HP/hỗ trợ trước hoặc cần skill thanh tẩy thứ hai.

- **Lợi ích tăng thêm:** Hồi thường danh nghĩa100 thành140 trước giới hạn HP thiếu, sau đó xóa thực một trạng thái có hại cũ nhất, CD3. Không còn bộ MAG cộng thêm.

- **Khác biệt khi cạnh tranh ô trang bị:** Threshold Salt bảo vệ đội sau thanh tẩy; Ledger khiến phép hồi HP cần thiết thực hiện thêm việc phẫu thuật cho một người đang chịu trạng thái bất lợi. Half Chalice lan hồi HP, không thanh tẩy.

- **Kết luận:** GIỮ. Áp hệ số hồi HP ngay trong hành động rồi thanh tẩy kết thúc chuỗi; không tính ngược lại điều kiện sau khi hiệu ứng xóa DoT thông thường của Mass Heal diễn ra về sau.

- **Kết luận sau rà soát:** GIỮ. Độ phù hợp cụ thể và các giới hạn trên hỗ trợ cơ chế hiện tại; điều này chưa xác lập mức cân bằng số liệu cuối cùng.
- **Rà phạm vi sử dụng:** Chuyên vai trò hồi HP: Acolyte, Plague Doctor và Paladin có hồi lặp lại thật; xét riêng mức tận dụng MAG.
- **Rà ngân sách chỉ số:** BỎ TOÀN BỘ CHỈ SỐ TĨNH. Tăng hồi HP hiệu quả kèm tẩy thực đã là tiện ích hoàn chỉnh cho người bệnh có trạng thái xấu. Không cần MAG để healer theo HP dùng cơ chế. Chỉ số hiện tại: Không có; chỉ cơ chế.

### sealed-retort

**Artifact:** Sealed Retort

- **Mục đích:** Thu hồi tài nguyên đã trả khi một phép Poison thông thường thực sự áp dụng hoặc làm mới có ích, hỗ trợ caster chuyên Poison.

- **Tương thích thực tế/bằng chứng:** Spreading Toxic Fog của Plague Doctor có Poison thông thường85%R1 và3 tick; Poison Bomb của Rogue áp dụng Poison trực tiếp không có trường xác suất nhưng là vật lý, với G0. Các lần áp dụng từ passive Contagion của Plague và Artifact Venomous Dagger được quy tắc đề xuất loại trừ rõ ràng.

- **Tình huống:** Doctor dùng Toxic Fog trong phòng nhiều địch còn sống không miễn nhiễm; nếu ít nhất một lần áp dụng Poison thông thường thực sự thành công, item hoàn một lần chứ không theo từng địch. Đây vẫn là điều kiện trạng thái class có xác suất, không phải kích hoạt chắc chắn được tưởng tượng ra.

- **Lợi ích tăng thêm:** Fog R1 giá12 hoàn6MP, giới hạn bởi8%M (Doctor cấp38 M259 =>20.72, nên tỷ lệ chi phí thực tế là giới hạn chặt). MAG28 và MP36 thường trực tại cấp38 vẫn hữu ích khi Poison bị kháng. Tối đa3 lần hoàn/phòng.

- **Khác biệt khi cạnh tranh ô trang bị:** Small Mana Gem hoàn20% từ bất kỳ lần thi triển tốn MP nào, lặp lại theo CD2; Retort hoàn nhiều hơn nhưng hữu hạn khi thực sự thiết lập Poison. Đây không phải đường trung gian cho Poison từ passive.

- **Kết luận:** GIỮ với thông tin rõ về tương thích caster so với Poison vật lý. Rogue dùng được phần MP nhưng lãng phí G; Doctor phù hợp đầy đủ nhất. Không hứa hoàn MP từ mọi lần Contagion kích hoạt.

- **Kết luận sau rà soát:** GIỮ. Độ phù hợp cụ thể và các giới hạn trên hỗ trợ cơ chế hiện tại; điều này chưa xác lập mức cân bằng số liệu cuối cùng.
- **Rà phạm vi sử dụng:** Gói chỉ số hẹp trong thực tế, không phải điều kiện khóa cứng một class: Doctor và Rogue gán Poison bằng skill, nhưng Rogue không nhận phần MAG. Có thể xét skill trực tiếp tốn MP làm mất HP mục tiêu đã Poison để mở build phối hợp Poison cho Mage/Warlock/Jester; giữ trần theo MP thực trả.
- **Rà ngân sách chỉ số:** TẠM GIỮ MAG/MP. MP tạo dự trữ dùng skill, MAG hỗ trợ pháp sư Poison giữa các lần hoàn hữu hạn. Bỏ MAG có nguy cơ khiến Unique yếu hơn trang bị MP Common; xử lý riêng phạm vi hẹp trước khi cắt ngân sách. Chỉ số hiện tại: MAG S(12,22); MP S(18,14).

### mirrored-buckle

**Cơ chế hiện hành:** [Mirrored Buckle](artifact-rework-1.3.0.vi.md#mirrored-buckle). Nội dung bên dưới ghi lại quy tắc cũ khi review.

**Artifact:** Mirrored Buckle

- **Mục đích:** Tái sử dụng bảo vệ cho đội vốn đã tạo lá chắn thực sự, thay vì tự tạo lá chắn từ Defense.

- **Tương thích thực tế/bằng chứng:** Bộ skill class hiện tại cung cấp Defense/bảo vệ bằng trạng thái, không phải lượng lá chắn được đề xuất. Nguồn đề xuất cụ thể là Tethered Needle trên healer, Heart of Stone, hoặc các món cùng nhóm Guardian Ember có cấp lá chắn. Heal của Acolyte kết hợp Tethered Needle có thể cấp lá chắn cho Knight mang Buckle.

- **Tình huống:** Acolyte hồi hiệu quả120HP cho Knight, Needle thêm42 lá chắn; một hành động trực tiếp thù địch tiêu hết42 và người mang sống sót. Buckle trả lại25 lá chắn (60%) sau hành động đó. Nó không thể kích hoạt chỉ từ buff Defense Guard thông thường.

- **Lợi ích tăng thêm:** Lần vỡ42 lá chắn đầu cung cấp thêm25 bảo vệ; lần vỡ25 lá chắn tiếp theo thêm15 nếu còn lần dùng thứ hai trong phòng. Lá chắn thực tế lớn hơn tăng lợi ích trong giới hạn thông thường; D(12,22) độc lập cấp25 Defense cho Knight cấp38.

- **Khác biệt khi cạnh tranh ô trang bị:** Heart of Stone tự tạo lá chắn trước đòn theo CD3; Buckle tăng giá trị lá chắn đã có và đã vỡ, với2 lần tái sử dụng hữu hạn. Đây là thành phần của hệ thống lá chắn đội, không phải item phản công tự hoạt động.

- **Kết luận:** SỬA metadata tương thích/build, không đổi bản sắc cơ chế: ghi Cần nguồn lá chắn thực sự; đặt Build thành Tái sử dụng lá chắn, và chỉ rõ nguồn đề xuất thực tế trong UI trang bị. Nếu không có nguồn, hiển thị hiệu ứng đặc trưng chưa khả dụng. Không ngụ ý Defense tạo lá chắn hoặc quảng bá món này tự khởi động được.

- **Kết luận sau rà soát:** MỞ LẠI — cần mở rộng phạm vi. Không có skill class tự nhiên tạo HP lá chắn thực. Cơ chế đặc trưng bắt buộc có Artifact khác. Hướng trong phần rà phạm vi chưa phải cơ chế đã áp dụng.
- **Cơ chế hiện tại:** Sau khi người mang sống sót qua hành động trực tiếp thù địch làm vỡ lá chắn của họ, tạo lá chắn mới bằng60% lượng HP lá chắn mà hành động đó đã tiêu.
- **Rà phạm vi sử dụng:** CẦN MỞ RỘNG. Không có skill class tự nhiên tạo HP lá chắn thực. Cơ chế đặc trưng bắt buộc có Artifact khác.
- **Rà ngân sách chỉ số:** GIỮ bộ phòng thủ hiện có cho sinh tồn thường giữa các lần bảo vệ có điều kiện. Iron Heel giữ đánh đổi chậm Speed có chủ đích; Guardian Ember cần sống khi nhận thay; bỏ Defense không sửa phụ thuộc nguồn lá chắn chưa chốt của Mirrored. Chỉ số hiện tại: DEF D(12,22).

### famine-cup

**Artifact:** Famine Cup

- **Mục đích:** Đổi sự độc lập với bình hồi thành khả năng dùng skill tốn MP hiệu quả khi MP thấp; đây là hạn chế thực tế cho caster gây sát thương lẫn healer.

- **Tương thích thực tế/bằng chứng:** Fire Pillar14R1 và Lightning Storm16R1 của Mage là phép ngốn MP thực sự. Blood Pact của Warlock hồi MP bằng skill, còn Eat/Drink khi Rest và hồi phục lúc lên cấp là các đường hồi không phải vật phẩm tiêu hao có thật. data/items.json có hiệu ứng restoreMp của bình MP.

- **Tình huống:** Warlock mang món này gần cạn MP trong trận guard dài và có thể tự dùng Blood Pact; Mage mang món này thay vào đó dựa vào hồi từ trang bị hoặc kế hoạch nghỉ đủ, và chấp nhận mất toàn bộ MP có nguồn gốc item ngay cả khi đồng đội khác dùng bình. Không cần hạn chế hồi HP từ skill thông thường.

- **Lợi ích tăng thêm:** Khi không có giảm giá khác, Fire Pillar14 tại MP thấp thành ceil8.4=9 (tiết kiệm5); LightningStorm16 thành ceil9.6=10 (tiết kiệm6), mỗi khi CD2 sẵn sàng. M+26% thường trực mở rộng dự trữ, nhưng ngưỡng dùng maxMP hiện tại. Vẫn không thể nạp lại bằng item.

- **Khác biệt khi cạnh tranh ô trang bị:** Cracked Spiral giảm giá lúc mở đầu dư MP trong3 lần dùng, không có curse; Famine lặp lại ở MP thấp nhưng từ chối nguồn hồi dự phòng.

- **Kết luận:** GIỮ cơ chế đã chỉnh, với xem trước giảm giá/chi phí chung và theo dõi đầy đủ nguồn của vật phẩm tiêu hao toàn đội/định kỳ. Cảnh báo trước khi ép trang bị; không cho bình do người khác dùng vượt qua curse.

- **Kết luận sau rà soát:** GIỮ. Độ phù hợp cụ thể và các giới hạn trên hỗ trợ cơ chế hiện tại; điều này chưa xác lập mức cân bằng số liệu cuối cùng.
- **Rà phạm vi sử dụng:** Không thấy yêu cầu chỉ một class trong điều kiện kích hoạt. Vẫn phải thỏa trạng thái chiến đấu, kẻ địch, tài nguyên và tương thích chỉ số đã nêu; không khẳng định mọi class có giá trị bằng nhau.
- **Rà ngân sách chỉ số:** GIỮ bộ lời nguyền đã khai báo. Dự trữ/tấn công hoặc phòng thủ dương cùng hình phạt rõ ràng là một đánh đổi; không xóa hình phạt hoặc âm thầm bỏ bù trừ trong lượt dọn chỉ số này. Chỉ số hiện tại: MP S(25,26).

### choirmasters-baton

**Cơ chế hiện hành:** [Choirmaster's Baton](artifact-rework-1.3.0.vi.md#choirmasters-baton). Nội dung bên dưới ghi lại quy tắc cũ khi review.

**Artifact:** Choirmaster's Baton

- **Mục đích:** Định kỳ điều phối summon sở hữu để tạo bùng nổ ngắn, với bonus buff totem thấp hơn thay vì tăng đầu ra liên tục.
- **Tương thích thực tế/bằng chứng:** data/summons.json có sát thương trực tiếp Goblin/Stone Golem/Imp, hồi trực tiếp Healer Spirit và sát thương nổ gốc Shadow Clone; data/classes.json liên kết Totem's Strength với summon. Summoner dùng trọn bộ; Ninja dùng nổ gốc nhưng không nhận MAG S(12,20). Tick Bleeding/Agony không đủ điều kiện.
- **Tình huống:** Có summon ở lượt người mang1 thì điều phối đến trước lượt người mang2; lần sẵn sàng kế tiếp là lượt4 và7. Hành động/nổ của summon trong khoảng đó được tính; đơn vị nhanh hơn đã hành động không được tăng ngược. Totem liên kết chỉ hưởng nửa tỷ lệ trong khoảng đó và về cường độ thường sau đó.
- **Lợi ích tăng thêm:** N=1/2/3 cho25/30/35% sát thương/hồi trực tiếp và12.5/15/17.5% cường độ buff totem. Với1 summon, buff totem8 điểm thành9, không phải10. Với3 summon, hồi trực tiếp danh nghĩa40 chỉ thành54 trong cửa sổ. DoT10 sát thương vẫn10; xác suất20% hoặc30% vẫn20% hoặc30%. Không được coi hệ số bùng nổ là mức tăng trung bình luôn có.
- **Khác biệt khi cạnh tranh ô trang bị:** Baton chỉ tăng đầu ra summon gốc đã liệt kê trong cửa sổ1 lượt mỗi3 lượt người mang. Crown of the Unburied tạo proc Artifact người mang riêng, không được tăng; Binding Spool bảo vệ summon bị thương. Khuếch đại totem không được tồn tại giữa các cửa sổ.
- **Kết luận:** ĐÃ ĐỔI. CD3, thời hạn1 lượt người mang và buff totem bằng nửa tỷ lệ hỗ trợ giữ Unique ở mức thiết kế; chưa có kết quả cân bằng số qua chơi thực.
- **Kết luận sau rà soát:** ĐÃ SỬA. Áp quy tắc bùng nổ định kỳ và nửa tỷ lệ totem của người dùng; giữ MAG S(12,20), Unique và tám phát hiện phạm vi khác còn mở.
- **Cơ chế hiện tại:** Đầu lượt theo lịch của người mang, nếu hết CD và có ít nhất một summon sở hữu còn sống, điều phối summon trong1 lượt người mang và bắt đầu CD3. Trong lượt đó, sát thương/hồi HP trực tiếp hợp lệ của summon tăng `25% + 5% * (N - 1)`; cường độ số của buff totem liên kết summon chỉ tăng đúng nửa tỷ lệ đó, `12.5% + 2.5% * (N - 1)`. N là số summon sở hữu còn sống hiện tại trong trận. Sát thương hợp lệ chỉ gồm sát thương skill/đánh thường/nổ gốc. Loại trừ DoT, HoT và mọi nhóm đầu ra khác.
- **Rà phạm vi sử dụng:** Summoner và Ninja có đường tự nhiên thật; MAG vẫn không dùng được cho Ninja và nổ clone phải thực sự xảy ra trong khoảng điều phối. Không khẳng định dùng chung cho đội không có summon sở hữu.
- **Rà ngân sách chỉ số:** GIỮ MAG. CD3/dài1 lượt và nửa tỷ lệ totem chỉ tác dụng định kỳ. MAG hỗ trợ phép thường của Summoner và sức tấn công thực lúc sinh summon; xóa là giảm sức mạnh đáng kể, không chỉ dọn dòng thừa. Ninja dùng cơ chế nổ mà không dùng chỉ số này. Giữ thời điểm và nửa tỷ lệ người dùng đã chốt. Chỉ số hiện tại: MAG S(12,20).

### leaden-mantle

**Artifact:** Leaden Mantle

- **Mục đích:** Tank chậm, giáp nặng và HP thấp chấp nhận nhận ít hồi HP từ skill hơn để đổi lấy kháng đòn trực tiếp đáng kể.

- **Tương thích thực tế/bằng chứng:** Paladin có SPD cơ bản5/DEF10/H125, Defiance và Lay on Hands tăng theo HP là công cụ tank thực tế; Interpose của Knight cũng thu hút sát thương. Tại cấp38 Paladin DEF79/H676, D(18,32) thường trực cộng38 Defense. Lay on Hands là hồi bằng skill và phải chịu phạt hồi HP nhận vào.

- **Tình huống:** Paladin xuống dưới40%HP khi đang giữ aggro cao; hành động trực tiếp sắp tới từ Zombie Knight hoặc Skeleton Guard được giảm. Hình phạt vẫn tồn tại ngoài ngưỡng đó, nên chỉ giữ HP cao không miễn curse.

- **Lợi ích tăng thêm:** Hành động trực tiếp đủ điều kiện vốn gây100HP còn65 trước các lớp còn lại; mỗi100 hồi HP bằng skill thông thường nhận vào còn80. Nguồn hồi từ Artifact giữ quy tắc riêng đã khai báo. SPD-3 có thể chủ động hỗ trợ item cần chậm hơn mục tiêu, nhưng vẫn là chi phí nhịp hành động.

- **Khác biệt khi cạnh tranh ô trang bị:** Armor Wholeness thưởng cho HP cao/không trạng thái; Mantle thưởng cho sống sót ở HP thấp và có hình phạt hồi phục thực sự. Iron Heel so Speed kẻ đánh nhưng không có curse HP thấp/hồi HP.

- **Kết luận:** GIỮ, với đánh đổi bất lợi rõ cho đội phụ thuộc healer và rủi ro bị chọn mục tiêu theo HP hiện tại. Không âm thầm biến phạt hồi HP thành cấm mọi hồi HP từ Artifact.

- **Kết luận sau rà soát:** GIỮ. Độ phù hợp cụ thể và các giới hạn trên hỗ trợ cơ chế hiện tại; điều này chưa xác lập mức cân bằng số liệu cuối cùng.
- **Rà phạm vi sử dụng:** Không thấy yêu cầu chỉ một class trong điều kiện kích hoạt. Vẫn phải thỏa trạng thái chiến đấu, kẻ địch, tài nguyên và tương thích chỉ số đã nêu; không khẳng định mọi class có giá trị bằng nhau.
- **Rà ngân sách chỉ số:** GIỮ bộ lời nguyền đã khai báo. Dự trữ/tấn công hoặc phòng thủ dương cùng hình phạt rõ ràng là một đánh đổi; không xóa hình phạt hoặc âm thầm bỏ bù trừ trong lượt dọn chỉ số này. Chỉ số hiện tại: DEF D(18,32); SPD -3.

### borrowed-breath

**Artifact:** Borrowed Breath

- **Mục đích:** Bùng nổ phép hữu hạn bằng HP, phù hợp caster có đội đủ sức chịu các chi phí HP trực tiếp nhỏ để đổi lấy cửa sổ sát thương quyết định.

- **Tương thích thực tế/bằng chứng:** Fire Pillar/Lightning Storm của Mage và Backstab của Rogue/Frenzied Slash của Viking là skill gây sát thương tốn MP thực. Cơ chế không giới hạn phép. Mage38 có H cơ bản437 trả khoảng13HP; không cộng MAG thường trực.

- **Tình huống:** Phòng chiến đấu đông địch cần phép diện rộng giết mối đe dọa trước khi chúng hành động lại; caster trả được3%HP cơ bản và có hỗ trợ hồi HP sau đó. Ở HP nguy kịch, họ không thể chi trả lần dùng skill tốn MP được tăng cường; đòn cơ bản miễn phí vẫn có thể dùng.

- **Lợi ích tăng thêm:** Hành động diện rộng vốn gây tổng200 sát thương HP trực tiếp có thể thêm tối đa90 sát thương trước tác động của HP thiếu/giới hạn, với chi phí khoảng13HP tại mốc cơ bản cấp38 minh họa. Ba lần kích hoạt trong phòng tốn tối đa9%H, không tạo lối farm kích hoạt từ sát thương thù địch.

- **Khác biệt khi cạnh tranh ô trang bị:** Covenant Ashes cần Faith đội thấp mà không tốn HP; Bloodthirsty tiêu thời lượng vết thương địch để hồi HP. Borrowed trực tiếp đổi HP người mang lấy bùng nổ của hành động sẵn có.

- **Kết luận:** GIỮ dưới dạng ứng viên, vẫn cần kiểm tra hao mòn thực tế: chi phí3% có thể rẻ trong đội hỗ trợ tốt, đây là hiệp lực chủ đích, nhưng không thể gọi là cân bằng chỉ từ phép tính. Hiển thị khả năng chi trả cả MP lẫn HP trước khi xếp hành động.

- **Kết luận sau rà soát:** GIỮ. Độ phù hợp cụ thể và các giới hạn trên hỗ trợ cơ chế hiện tại; điều này chưa xác lập mức cân bằng số liệu cuối cùng.
- **Rà phạm vi sử dụng:** Không thấy yêu cầu chỉ một class trong điều kiện kích hoạt. Vẫn phải thỏa trạng thái chiến đấu, kẻ địch, tài nguyên và tương thích chỉ số đã nêu; không khẳng định mọi class có giá trị bằng nhau.
- **Rà ngân sách chỉ số:** BỎ TOÀN BỘ CHỈ SỐ TĨNH. Tăng45% sát thương skill tốn MP cùng hiến tế3%H sẵn có định hình đánh đổi lời nguyền. Bỏ MAG mở build skill vật lý lẫn phép; giữ giá HP và giới hạn phòng. Chỉ số hiện tại: Không có; chỉ cơ chế.

### sleepless-watch

**Cơ chế hiện hành:** [Sleepless Watch](artifact-rework-1.3.0.vi.md#sleepless-watch). Nội dung bên dưới ghi lại quy tắc cũ khi review.

**Artifact:** Sleepless Watch

- **Mục đích:** Giữ lại một hành động theo lịch quan trọng khi roll Fear Broken thông thường lẽ ra hủy nó.

- **Tương thích thực tế/bằng chứng:** Trong data/balance-config.json, Fear Broken bắt đầu100 và xác suất mất kiểm soát25%; runCharacterTurn trong combat.ts roll sau kiểm tra stun. Heal/Mass Heal của Acolyte hoặc Ice Age của Mage có thể quyết định trận. Retribution của Paladin bỏ qua hiệu ứng Fear, nên Paladin không phải người dùng hiệu ứng đặc trưng.

- **Tình huống:** Acolyte chịu Fear nặng trong trận Dark Knight/Lich kéo dài lẽ ra mất lần hồi HP giữ đội sống; Watch đang sẵn sàng chuyển riêng roll mất kiểm soát đó thành hành động và giảm10Fear. Nó không ngăn stun hoặc DoT gây chết trước hành động.

- **Lợi ích tăng thêm:** Lợi ích là giữ nguyên cả hành động đã xếp lệnh cùng giảm10Fear. CD4 giới hạn lặp lại ngăn mất lượt; không cộng HP thường trực trước hoặc sau proc.

- **Khác biệt khi cạnh tranh ô trang bị:** Pendant Calm từ từ giảm Fear cao; Watch bảo vệ trước sự kiện mất lượt thực tế. Phantom bảo vệ một đòn đánh tới; không khôi phục hành động mất do Fear.

- **Kết luận:** GIỮ. Điều kiện chủ đích kế thừa roll mất lượt25% thông thường; không tuyên bố miễn nhiễm Fear hoàn toàn tự động hoặc khuyên Paladin dùng vì hiệu ứng này.

- **Kết luận sau rà soát:** GIỮ. Độ phù hợp cụ thể và các giới hạn trên hỗ trợ cơ chế hiện tại; điều này chưa xác lập mức cân bằng số liệu cuối cùng.
- **Rà phạm vi sử dụng:** Không thấy yêu cầu chỉ một class trong điều kiện kích hoạt. Vẫn phải thỏa trạng thái chiến đấu, kẻ địch, tài nguyên và tương thích chỉ số đã nêu; không khẳng định mọi class có giá trị bằng nhau.
- **Rà ngân sách chỉ số:** BỎ TOÀN BỘ CHỈ SỐ TĨNH. Ngăn mất hành động theo lịch vì Fear kèm giảm10 Fear đã tạo cơ chế đặc trưng. HP thêm là bảo hiểm chung, không phải điều kiện cần. Chỉ số hiện tại: Không có; chỉ cơ chế.

### fused-twin-coins

**Cơ chế hiện hành:** [Fused Twin Coins](artifact-rework-1.3.0.vi.md#fused-twin-coins). Nội dung bên dưới ghi lại quy tắc cũ khi review.

**Artifact:** Fused Twin Coins

- **Mục đích:** Bảo vệ người đánh nối tiếp và đáp trả cho đồng đội đã giúp mở đòn trên cùng mục tiêu, hỗ trợ phối hợp tập trung hỏa lực.

- **Tương thích thực tế/bằng chứng:** Breach của Knight áp Breached1 lượt và có+15 thứ tự lượt; người tấn công khác trong đội có thể đánh cùng mục tiêu sau đó. Rogue20 có thể đi trước Speed8 thông thường của Knight, nhưng ưu tiên Breach cho phép chuẩn bị trong cùng vòng (classes.json, thứ tự lượt combat.ts).

- **Tình huống:** Knight dùng Breach lên guard còn sống; Rogue nối tiếp bằng Backstab. Nếu người đánh trước vẫn sống, Coins cấp lá chắn cho Rogue và hồi HP cho đồng đội đủ điều kiện gần nhất. Không hứa lợi ích nếu đòn đầu đã giết mục tiêu.

- **Lợi ích tăng thêm:** Tại cấp38 Rogue nhận74 lá chắn (12%H614), Knight hồi36(5%H717) nếu thiếu HP. +28Attack cho Rogue và +17Defense là độc lập. CD3 giới hạn lặp lại; HP thiếu/sức chứa lá chắn có thể làm lãng phí một phần gói nhưng không tạo hồi phục giả.

- **Khác biệt khi cạnh tranh ô trang bị:** Hourkeeper Eye mở sát thương cho đòn đội về sau; Coins trả độ bền cho cặp sau hợp tác thực tế cùng vòng. Không thêm phần trăm sát thương và không tạo chuỗi gây sát thương/hỗ trợ tùy tiện.

- **Kết luận:** GIỮ Unique. Đánh giá lịch sử sát thương trực tiếp thực tế, không theo ý định đã xếp; đòn triệu hồi/Artifact không được tạo giả thành viên phối hợp trong đội.

- **Kết luận sau rà soát:** GIỮ. Độ phù hợp cụ thể và các giới hạn trên hỗ trợ cơ chế hiện tại; điều này chưa xác lập mức cân bằng số liệu cuối cùng.
- **Rà phạm vi sử dụng:** Không thấy yêu cầu chỉ một class trong điều kiện kích hoạt. Vẫn phải thỏa trạng thái chiến đấu, kẻ địch, tài nguyên và tương thích chỉ số đã nêu; không khẳng định mọi class có giá trị bằng nhau.
- **Rà ngân sách chỉ số:** GIỮ ATK/DEF. Người mang phải đánh thực vào địch cùng mục tiêu rồi nhận bảo vệ và giúp đồng đội; tấn công cùng độ bền chủ đích hỗ trợ vai trò phối hợp. Chỉ số hiện tại: ATK S(12,18); DEF D(10,18).

### covenant-of-ashes

**Artifact:** Covenant of Ashes

- **Mục đích:** Sức mạnh skill tốn MP ở Faith thấp cho đội chủ động vận hành với ngọn đuốc sắp tắt, với cả đường tấn công lẫn hồi HP.

- **Tương thích thực tế/bằng chứng:** Faith giảm theo phòng, boon ở temple tốn20Faith và Faith thấp nhân lượng Fear tăng (survival.ts, balance-config.json faith/temple). Paladin bỏ qua hiệu ứng Fear và có Lay on Hands/Cross Slash/Vigil; Acolyte có hồi HP phép tốn MP; Mage có sát thương tốn MP.

- **Tình huống:** Sau khi chi Faith hoặc đi xuống lâu, Faith đội<40 tăng sức mạnh các skill tốn MP hữu ích tiếp theo. Paladin có thể tận dụng lợi ích chiến đấu trong khi miễn hình phạt hiệu suất từ Fear, nhưng đồng đội vẫn chịu áp lực sinh tồn toàn đội.

- **Lợi ích tăng thêm:** Tối đa3 hành động trong phòng tăng35% sát thương trực tiếp và35% hồi bằng skill; thành phần hợp lệ100 thành135 trước các giới hạn khác. Giữ MAG S(18,26), không cộng HP, không hồi Faith.

- **Khác biệt khi cạnh tranh ô trang bị:** Borrowed Breath trả HP mỗi lần bùng nổ; Ashes yêu cầu Faith đội thấp. Famine điều chỉnh chi phí MP; Ashes điều chỉnh đầu ra skill hiện có. Tier Unique phù hợp mà không cần dựng thêm hệ thống con.

- **Kết luận:** GIỮ. Điều kiện phải yêu cầu có thành phần sát thương/hồi HP thực sự được tác động; skill chỉ trạng thái/chỉ triệu hồi không được tiêu lượt dùng trong phòng chỉ vì có trả MP và Faith thấp.

- **Kết luận sau rà soát:** ĐÃ SỬA / LÀM RÕ. Chỉ tiêu lượt dùng trong phòng khi sát thương trực tiếp hoặc hồi HP hiệu quả bằng skill thực sự hưởng lợi; lần dùng chỉ trạng thái hoặc chỉ triệu hồi không đủ điều kiện.
- **Cơ chế hiện tại:** Skill tốn MP thực hiện khi Faith dưới40 nhận +35% sát thương trực tiếp và +35% hồi HP bằng skill.
- **Rà phạm vi sử dụng:** Không thấy yêu cầu chỉ một class trong điều kiện kích hoạt. Vẫn phải thỏa trạng thái chiến đấu, kẻ địch, tài nguyên và tương thích chỉ số đã nêu; không khẳng định mọi class có giá trị bằng nhau.
- **Rà ngân sách chỉ số:** GỌN LẠI. Giữ Magic hỗ trợ tấn công/hồi HP cho hướng pháp sư; bỏ HP cộng thêm không liên quan khỏi bộ Faith thấp. Chỉ số hiện tại: MAG S(18,26).

## Epic — 14 mục
### festering-reliquary

**Cơ chế hiện hành:** [Festering Reliquary](artifact-rework-1.3.0.vi.md#festering-reliquary). Nội dung bên dưới ghi lại quy tắc cũ khi review.

**Artifact:** Festering Reliquary

- **Mục đích:** Biến tự gây trạng thái bất lợi nguy hiểm thành hao mòn trên diện rộng lên địch, đồng thời bảo vệ tin cậy trước DoT nhận vào.
- **Tương thích thực tế/bằng chứng:** Acolyte dùng được `purify`, `mass-heal` và `sanctuary`; Paladin có HP/Defense cao và `lay-on-hands`, dù G thấp hơn. `data/status-effects.json` định nghĩa đủ sáu ứng viên cơ bản: Poisoned, Burning, Acid Burn, Bleeding, Agony và Hexed. `resolver.ts:statusDamageAfterDefense` cho thấy tick DoT trên nhân vật bỏ qua Defense thông thường, nên món này cung cấp cách phòng vệ thực sự khác cho nhân vật Defense cao.
- **Tình huống:** `venom-bite` của Giant Spider áp Poison II; `crimson-talon` của Vampire Lord áp Bleeding; `rotting-embrace` của Zombie Knight áp Agony. Người mang còn sống nhận giảm30% ngay cả khi roll tự gây60% thất bại. Trong trận guard kèm quái phụ thực tế, tự áp dụng thành công từ nguồn Artifact lan cùng DoT đó lên địch còn lại có thể chọn làm mục tiêu.
- **Lợi ích tăng thêm:** Tick DoT thông thường nhận100HP còn70 trước lá chắn/làm tròn cuối. Xác suất60% là một roll tự áp dụng, không bảo đảm mỗi lượt; mỗi họ trong sáu họ xác suất bằng nhau có xác suất chọn vô điều kiện10% trước miễn nhiễm/quy tắc họ trạng thái. Xác suất áp lên địch chỉ là100% sau khi tự gây thành công; sát thương vẫn tuân theo loại, trạng thái và quy tắc boss.
- **Khác biệt khi cạnh tranh ô trang bị:** Khác Ashbound Brooch, nó không chờ đòn trực tiếp thù địch khi đã chịu trạng thái bất lợi. Khác Vessel of the Black Tide, nó không cần địch chết với nhiều trạng thái phối hợp. Độ bao phủ rộng được đổi bằng tự gây hại thực sự và ràng buộc trang bị Cursed.
- **Kết luận:** **GIỮ**, bảo toàn chính xác thông số30%/60%/100%/2-tick của người dùng. Sửa thời điểm tick chung và giữ thông tin nguồn/lần kích hoạt qua làm mới. Không quảng bá AoE bị nguyền là chắc chắn mỗi lượt hoặc để tick của nó lan đệ quy.

- **Kết luận sau rà soát:** GIỮ. Độ phù hợp cụ thể và các giới hạn trên hỗ trợ cơ chế hiện tại; điều này chưa xác lập mức cân bằng số liệu cuối cùng.
- **Rà phạm vi sử dụng:** Không thấy yêu cầu chỉ một class trong điều kiện kích hoạt. Vẫn phải thỏa trạng thái chiến đấu, kẻ địch, tài nguyên và tương thích chỉ số đã nêu; không khẳng định mọi class có giá trị bằng nhau.
- **Rà ngân sách chỉ số:** GỌN LẠI. Giữ HP để chịu gánh nặng tự DoT thực; bỏ MAG vì không nhóm nào trong sáu DoT hoặc giảm30% DoT nhận tăng theo MAG. Chỉ số hiện tại: HP S(45,20).

### crown-of-destruction

**Cơ chế hiện hành:** [Crown of Destruction](artifact-rework-1.3.0.vi.md#crown-of-destruction). Nội dung bên dưới ghi lại quy tắc cũ khi review.

**Artifact:** Crown of Destruction

- **Mục đích:** Thêm sát thương dọn phòng cho ultimate vốn hữu ích, đặc biệt ultimate đơn mục tiêu.
- **Tương thích thực tế/bằng chứng:** `deadeye-shot` của Archer là ultimate đơn mục tiêu ở cấp35, giá16/CD5 tại rank I; `flurry-assault` của Rogue và `death-mark` của Ninja cũng là ultimate đơn mục tiêu. Gói A thường trực thực sự phục vụ các người dùng vật lý này. `martyrs-oath` phòng thủ của Paladin là nguồn kích hoạt ultimate hợp lệ khác, nhưng đầu tư A của item kém hiệu quả hơn ở đó.
- **Tình huống:** Dùng Deadeye Shot lên mục tiêu hỗ trợ/quái phụ ưu tiên khi Orc Chieftain và một đơn vị triệu hồi khác còn sống; bùng nổ bổ sung gây sát thương lên các địch hợp lệ còn sống khác. Với một boss còn sống duy nhất, bùng nổ vẫn thêm sát thương nếu ultimate không giết nó. Nếu ultimate dọn hết trận, sát thương thêm không có ích, một giới hạn kết liễu được nêu trung thực.
- **Lợi ích tăng thêm:** Với Rogue cấp60 P202, đòn có0.70*202=141.4 chỉ số tấn công mỗi mục tiêu hợp lệ trước Defense/kháng chủng tộc. Đây là phần thêm ngoài ultimate thông thường, không phải70% sát thương thực tế của nó. CD4 Artifact không tạo hạn chế bổ sung lớn cho ultimate gốc CD5.
- **Khác biệt khi cạnh tranh ô trang bị:** Khác Stormglass Orb, món này tăng một ultimate lớn bằng sát thương diện rộng thay vì thêm một đòn tập trung cho phép tốn MP thường dùng. Khác Vessel, không cần chuẩn bị hai trạng thái rồi hạ gục.
- **Kết luận:** **GIỮ**. Thông tin phù hợp nên ưu tiên người dùng ultimate vật lý; không ngụ ý chỉ số A có giá trị trên Mage. Liệt kê mục tiêu hợp lệ không được tự tạo giới hạn tầm cận chiến.

- **Kết luận sau rà soát:** GIỮ. Độ phù hợp cụ thể và các giới hạn trên hỗ trợ cơ chế hiện tại; điều này chưa xác lập mức cân bằng số liệu cuối cùng.
- **Rà phạm vi sử dụng:** Không thấy yêu cầu chỉ một class trong điều kiện kích hoạt. Vẫn phải thỏa trạng thái chiến đấu, kẻ địch, tài nguyên và tương thích chỉ số đã nêu; không khẳng định mọi class có giá trị bằng nhau.
- **Rà ngân sách chỉ số:** GIỮ Attack làm nền người đánh vật lý đã định hình. Nó tăng hit thường và khả năng kết liễu thật giữa lợi ích hữu hạn/có điều kiện; không tăng proc được ghi rõ theo A/P cơ bản. Chỉ số hiện tại: ATK S(18,24).

### immortal-heart

**Cơ chế hiện hành:** [Immortal Heart](artifact-rework-1.3.0.vi.md#immortal-heart). Nội dung bên dưới ghi lại quy tắc cũ khi review.

**Artifact:** Immortal Heart

- **Mục đích:** Sống sót trước đòn nguy hiểm khi đã bị thương, không giả vờ hồi sinh hay chặn đòn bất ngờ từ đầy HP xuống không.
- **Tương thích thực tế/bằng chứng:** Knight có tăng trưởng H/DEF cao và skill Interpose/aggro thực tế; Paladin cũng có tăng trưởng H/DEF lớn với `defiance`. `diseased-blade`/`rotting-embrace` của Zombie Knight và `stoneshear` của Ancient Golem là đòn trực tiếp nặng có thật.
- **Tình huống:** Người tuyến trước bị thương nhận hành động trực tiếp nặng tiếp theo. Nếu ở bằng hoặc dưới ngưỡng khi hành động bắt đầu, lá chắn và giảm sát thương sẵn có trước sát thương của nó. Vượt xuống ngưỡng giữa hành động không tương đương bắt đầu ở dưới ngưỡng.
- **Lợi ích tăng thêm:** Knight cấp60 H932 cung cấp233 lá chắn. HP thường trực cộng280 và Defense cộng ít nhất24 theo D(12,18). Hành động thù địch vốn gây300HP còn225 nhờ giảm25%; lá chắn mới233 có thể hấp thụ nó. Đây là tính toán giảm trừ với giả định không có lá chắn/giới hạn trước đó, không phải dự đoán sát thương boss.
- **Khác biệt khi cạnh tranh ô trang bị:** Guardian's Unburnt Ember bảo vệ người khác và hồi phục sau chuyển hướng sát thương. Immortal Heart bảo vệ người mang đã bị thương trước sát thương, với gói độ bền thường trực lớn hơn nhiều.
- **Kết luận:** **GIỮ**. Hiển thị rõ ngưỡng được xét trước hành động và không hồi sinh. Không gọi đây là tự động cứu khỏi mọi đòn chí tử.

- **Kết luận sau rà soát:** GIỮ. Độ phù hợp cụ thể và các giới hạn trên hỗ trợ cơ chế hiện tại; điều này chưa xác lập mức cân bằng số liệu cuối cùng.
- **Rà phạm vi sử dụng:** Không thấy yêu cầu chỉ một class trong điều kiện kích hoạt. Vẫn phải thỏa trạng thái chiến đấu, kẻ địch, tài nguyên và tương thích chỉ số đã nêu; không khẳng định mọi class có giá trị bằng nhau.
- **Rà ngân sách chỉ số:** GIỮ HP/DEF. Nền cứu nguy bền cần cả lượng HP dự phòng lớn và giảm sát thương thường trước khi lá chắn/ward HP thấp CD4 cứu được đòn. HP tối đa thêm không tăng lá chắn theo H cơ bản. Chỉ số hiện tại: HP S(80,30); DEF D(12,18).

### reapers-covenant

**Cơ chế hiện hành:** [Reaper's Covenant](artifact-rework-1.3.0.vi.md#reapers-covenant). Nội dung bên dưới ghi lại quy tắc cũ khi review.

**Artifact:** Reaper's Covenant

- **Mục đích:** Cho người kết liễu vật lý giữ lượng HP hồi từ mạng hạ gục thực tế xuyên suốt lượt chơi, với phần hồi dư trở thành lá chắn vừa phải chỉ cho phần còn lại của trận hiện tại.
- **Tương thích thực tế/bằng chứng:** `backstab`/`flurry-assault` của Rogue, `aimed-shot`/`deadeye-shot` của Archer, đòn nhiều hit của Ninja và kết liễu bằng đòn cơ bản đều cung cấp mạng hạ gục trực tiếp thông thường thực tế. Công thức H và A cấp60 của nhân vật khiến tăng A thường trực và hồi phục có giá trị đáng kể.
- **Tình huống:** Người tấn công kết liễu một con dơi của Vampire Lord hoặc Skeleton Mage thường trước khi quay lại guard. Item tạo hồi phục từ mạng hạ gục mà không dùng hành động healer. Hồi phục từ hạ kẻ địch cuối phải hoàn tất như hồi phục phi tấn công trước khi thoát chiến đấu, nếu không vai trò chống hao mòn sẽ biến mất.
- **Lợi ích tăng thêm:** Rogue H801 cho96HP hồi danh nghĩa mỗi lần kích hoạt; ba lần dùng cho tối đa288HP trong phòng. Nếu chỉ thiếu30HP,66 có thể thành lá chắn, dưới giới hạn chuyển80 lá chắn. Khi đầy HP, áp giới hạn80 chứ không phải96 giả định.
- **Khác biệt khi cạnh tranh ô trang bị:** Vampiric Fang trả lại phần trăm sát thương trên số đòn hữu hạn, kể cả không hạ gục. Reaper trả lợi ích riêng cho kết liễu và giữ được một phần hồi vốn sẽ lãng phí thành bảo vệ.
- **Kết luận:** **GIỮ**. Không khẳng định món này cứu người mang trước mạng hạ gục trong trận chỉ có một boss; đây là trang bị dọn địch/chống hao mòn với gói sát thương thường trực mạnh.

- **Kết luận sau rà soát:** GIỮ. Độ phù hợp cụ thể và các giới hạn trên hỗ trợ cơ chế hiện tại; điều này chưa xác lập mức cân bằng số liệu cuối cùng.
- **Rà phạm vi sử dụng:** Không thấy yêu cầu chỉ một class trong điều kiện kích hoạt. Vẫn phải thỏa trạng thái chiến đấu, kẻ địch, tài nguyên và tương thích chỉ số đã nêu; không khẳng định mọi class có giá trị bằng nhau.
- **Rà ngân sách chỉ số:** GIỮ Attack làm nền người đánh vật lý đã định hình. Nó tăng hit thường và khả năng kết liễu thật giữa lợi ích hữu hạn/có điều kiện; không tăng proc được ghi rõ theo A/P cơ bản. Chỉ số hiện tại: ATK S(14,22).

### eternal-scholars-tome

**Cơ chế hiện hành:** [Eternal Scholar's Tome](artifact-rework-1.3.0.vi.md#eternal-scholars-tome). Nội dung bên dưới ghi lại quy tắc cũ khi review.

**Artifact:** Eternal Scholar's Tome

- **Mục đích:** Hành động đắt MP của caster hỗ trợ MP cho thành viên khác mà không trở thành máy sinh MP ròng từ cùng một khoản chi.
- **Tương thích thực tế/bằng chứng:** Mage, Acolyte, Summoner và Warlock có tăng trưởng G/M cao. Tại L60, Mage G189/M394; Acolyte M343; Summoner M348; Warlock M369. Quy tắc hiện tại yêu cầu một skill trả15%M: Mage59.1, Acolyte51.45, Summoner52.2, Warlock55.35MP. Không có skill class hiện đã mở nào trong cả12 class đạt ngưỡng riêng tại L46,60,75 hoặc100. Điều này được tính từ mọi rank thực tế đã mở, không đoán từ mô tả.
- **Tình huống:** Khi sửa điều kiện, Lightning Storm R2 của Mage (17MP tại L60) có thể chuyển8MP cho Acolyte cạn MP, đủ một Heal rank3 (8MP). Mage vốn đã thực hiện đòn diện rộng hợp lý; không cần hành động hỗ trợ đệm hoặc chuỗi nhân tạo.
- **Lợi ích tăng thêm:** Bỏ ngưỡng: floor(0.5*17)=8, hoặc10 từ Ice Age R1 giá20. Gói thường trực cho Mage L60 cộng45G và79maxMP. Chuyển MP chia chung tổng phân bổ chi phí đã trả của hành động nguồn và không vượt MP thiếu của đồng đội.
- **Khác biệt khi cạnh tranh ô trang bị:** Small Mana Gem hoàn chính chi phí người trả. Scholar's Insight thưởng cho buff đồng đội hữu ích và lợi một người nhận. Tome phân phối lại tỷ lệ lớn hơn của bất kỳ hành động thực sự tốn MP nào cho thành viên khác, kèm gói hai chỉ số caster mạnh.
- **Kết luận:** **SỬA:** bỏ hoàn toàn ngưỡng15%-M-cơ-bản cho một skill; kích hoạt sau mọi skill thông thường thực sự trả MP, giữ tổng50% chi phí thực cho đội/CD3 và không tự hoàn. Tạm giữ Epic vì gói chỉ số/hỗ trợ kết hợp, không thêm ưu đãi cooldown hoặc giảm giá không liên quan chỉ để biện minh màu rarity. Cân bằng sau này phải đo liệu8–10MP mỗi đợt đủ điều kiện có ý nghĩa qua các phòng thực tế không.

- **Kết luận sau rà soát:** ĐÃ SỬA / LÀM RÕ. Bỏ điều kiện một lần trả15%MP cơ bản không thể đạt; giữ phân phối lại ổn định50% chi phí đã trả, CD3 và không tự hoàn.
- **Cơ chế hiện tại:** Sau khi người mang thực hiện skill thông thường tốn MP, hồi tổng lượng MP bằng50% chi phí MP thực tế của skill đó cho những thành viên khác còn sống trong đội.
- **Rà phạm vi sử dụng:** Không thấy yêu cầu chỉ một class trong điều kiện kích hoạt. Vẫn phải thỏa trạng thái chiến đấu, kẻ địch, tài nguyên và tương thích chỉ số đã nêu; không khẳng định mọi class có giá trị bằng nhau.
- **Rà ngân sách chỉ số:** GIỮ MAG/MP. Magic hỗ trợ đầu ra pháp sư thường; dự trữ MP trả cho các phép chuyển MP thực đã tiêu sang đồng đội mà không hoàn cho người mang. Cả hai phục vụ vai trò phân phối tài nguyên. Chỉ số hiện tại: MAG S(16,24); MP S(25,20).

### snapped-ritual-blade

**Cơ chế hiện hành:** [Snapped Ritual Blade](artifact-rework-1.3.0.vi.md#snapped-ritual-blade). Nội dung bên dưới ghi lại quy tắc cũ khi review.

**Artifact:** Snapped Ritual Blade

- **Mục đích:** Tận dụng phá giáp thực sự để skill vật lý nặng hơn và được dùng lại sớm hơn.
- **Tương thích thực tế/bằng chứng:** `jeer` của Jester áp `weakened` không có xác suất riêng từng hiệu ứng ở mọi rank; `weakened` thực sự giảm Defense trong `data/status-effects.json`. Jester SPD18 đi trước Archer13, Viking11 và Knight8, tạo chuẩn bị cùng vòng. Archer `piercing-arrow` CD2 hoặc Viking `desperate-cleave` CD3 là người dùng hợp lý. Knight `breach` áp `breached`, vốn là damageTakenPercent chứ không giảm Defense; không được quảng bá nó là debuff trực tiếp mở điều kiện.
- **Tình huống:** Jester Jeer -> Archer Piercing Arrow lên Skeleton Guard hoặc địch thường có giáp; địch có trạng thái giảm Defense thực sự trước đòn.
- **Lợi ích tăng thêm:** Archer cấp60 A190 nhận57A thường trực theo hệ số30%; mục tiêu đủ điều kiện sau đó nhận thêm hệ số trực tiếp40%. CD2 được gán của Piercing Arrow giảm còn1 rồi về0 cuối vòng đó, cho dùng lại sớm hơn skill chưa sửa. Giảm Backstab vốn CD1 xuống sàn1 không lợi thời điểm; tăng sát thương vẫn tồn tại.
- **Khác biệt khi cạnh tranh ô trang bị:** Hunter's Tally Stick bỏ qua Defense khi HP mục tiêu thấp. Món này thưởng cho phá giáp từ trước và đổi nhịp skill đã dùng, không phải ngưỡng kết liễu chung.
- **Kết luận:** **GIỮ** với nhãn tương thích chính xác. Kiểm tra hệ số Defense âm thực tế, không dựa tên, và không nhầm dễ tổn thương `breached` với mất giáp.

- **Kết luận sau rà soát:** GIỮ. Độ phù hợp cụ thể và các giới hạn trên hỗ trợ cơ chế hiện tại; điều này chưa xác lập mức cân bằng số liệu cuối cùng.
- **Rà phạm vi sử dụng:** Nhiều người mang vật lý, nhiều nguồn giảm Defense thật trong đội; không phụ thuộc một class mở điều kiện duy nhất.
- **Rà ngân sách chỉ số:** GIỮ Attack làm nền người đánh vật lý đã định hình. Nó tăng hit thường và khả năng kết liễu thật giữa lợi ích hữu hạn/có điều kiện; không tăng proc được ghi rõ theo A/P cơ bản. Chỉ số hiện tại: ATK S(18,30).

### stormglass-orb

**Artifact:** Stormglass Orb

- **Mục đích:** Thêm một đòn phép tập trung cho việc dùng phép đều đặn mà không cần roll kích hoạt thứ hai.
- **Tương thích thực tế/bằng chứng:** Fireball/Lightning Bolt/Fire Pillar của Mage, Fire Vial/Toxic Fog của Plague Doctor, Hex/Soul Rend của Warlock có đòn xử lý thông thường tăng theo phép. Cần điều kiện phép theo đòn đã xử lý; riêng loại nguyên tố không phải cờ hệ số/phân loại. Ultimate sét lấy A của Viking không tự động thuộc nhóm này.
- **Tình huống:** Fireball gây sát thương nhưng chưa giết guard bền bỉ; Orb đánh cùng mục tiêu còn sống. Phép diện rộng có thể tìm mục tiêu đầu tiên đã chịu sát thương và còn sống, nên item không cần đội nhiều caster hay chuẩn bị trạng thái riêng.
- **Lợi ích tăng thêm:** Với Mage cấp60 G189, đòn cung cấp132.3 chỉ số tấn công sét trước giảm trừ mỗi lần CD2 sẵn sàng; item còn cho57G. Đây không phải70% sát thương cuối của phép, nên phần sát thương cố định của phép ở đầu tiến trình không nhân đôi nó.
- **Khác biệt khi cạnh tranh ô trang bị:** Thunder Totem tự đánh mục tiêu ngẫu nhiên. Resonant Fork tạo cửa sổ phép cho đội về sau sau sát thương diện rộng. Orb nối đòn tức thì, dễ dự đoán vào mục tiêu trọng tâm còn sống của phép hiện tại.
- **Kết luận:** **GIỮ**. Mục tiêu chính đã chết mà không có mục tiêu khác thực sự chịu sát thương thông thường còn sống thì đúng là không có mục tiêu bổ sung; UI không được hứa chuyển sang địch skill chưa từng gây sát thương.

- **Kết luận sau rà soát:** GIỮ. Độ phù hợp cụ thể và các giới hạn trên hỗ trợ cơ chế hiện tại; điều này chưa xác lập mức cân bằng số liệu cuối cùng.
- **Rà phạm vi sử dụng:** Chuyên pháp sư với nhiều class tự nhiên, gồm Mage/Warlock/Jester khi hành động thực tế hợp lệ; không khóa một class.
- **Rà ngân sách chỉ số:** GIỮ Magic làm nền pháp sư tự nhiên cho sát thương/hồi thường giữa các kích hoạt giới hạn. Giá trị hành động thường vẫn tính trong ngân sách; proc theo G cơ bản không tăng từ Magic thêm này. Không xóa các hạn chế phạm vi hiện có. Chỉ số hiện tại: MAG S(20,30).

### unbroken-seal

**Artifact:** Unbroken Seal

- **Mục đích:** Giữ người tuyến trước chịu áp lực Fear hoạt động được và bảo vệ trước một trạng thái có hại về sau.
- **Tương thích thực tế/bằng chứng:** `survival.ts:applyRoundFear` thêm Fear môi trường thông thường cuối vòng; khi độ sâu tăng, nó có thể đạt giới hạn cơ bản/HP thấp đã cấu hình. Đòn đánh thêm Fear riêng. Các ngưỡng trong `resolver.ts` cho thấy Panicked bắt đầu70 và Broken100; giảm25 có thể chuyển75->50 hoặc100->75. Knight/Archer/Viking hưởng lợi; passive Paladin bỏ qua rõ hình phạt Fear trong chiến đấu, nên không phải người hưởng chính.
- **Tình huống:** Knight bảo vệ đồng đội tích áp lực vòng khi bị thương trong trận guard; giảm25Fear có thể tránh mất hành động hoặc phạt sát thương về sau. enfeeble của Zombie Knight hoặc web của Spider kế tiếp là cơ hội hủy có ý nghĩa.
- **Lợi ích tăng thêm:** Giảm25Fear chắc chắn khi có mức tăng thực tế đủ điều kiện, cộng Defense theo ngân sách24% và gói16%HP cơ bản. Hiệu ứng hủy đang chờ chỉ áp cho một lần áp dụng về sau, không miễn mọi trạng thái và không xóa ngược debuff của hành động kích hoạt.
- **Khác biệt khi cạnh tranh ô trang bị:** Knotted Red Thread hủy ngay hai trạng thái nhưng không giảm Fear lớn. Seal kết hợp hồi phục Fear lặp lại với hiệu ứng hủy chờ có thời hạn và độ bền đáng kể.
- **Kết luận:** **SỬA câu chữ/nguồn kích hoạt:** 'sau khi Fear tăng dương thông thường trong chiến đấu, gồm áp lực môi trường mỗi vòng hoặc đòn thù địch, nếu Fear>=70' thay vì chỉ 'Fear tăng từ thù địch'. Loại chi phí Artifact tự trả/hiệu ứng kết thúc chuỗi để curse không tự farm hiệu ứng. Giữ25/CD4 và thời lượng hủy chờ. Nếu không, vai trò Fear quảng bá sẽ bỏ sót nguồn Fear lớn của engine.

- **Kết luận sau rà soát:** ĐÃ SỬA / LÀM RÕ. Bao gồm Fear môi trường thông thường trong chiến đấu cùng đòn thù địch; loại vòng lặp tự trả/chuyển Fear từ Artifact.
- **Cơ chế hiện tại:** Sau một lần Fear tăng dương thông thường trong chiến đấu, gồm áp lực môi trường mỗi vòng hoặc hành động thù địch, khiến người mang ở bằng hoặc trên70Fear, giảm25Fear của người mang và hủy lần áp trạng thái có hại thù địch tiếp theo lẽ ra trúng trước cuối lượt người mang tiếp theo.
- **Rà phạm vi sử dụng:** Không thấy yêu cầu chỉ một class trong điều kiện kích hoạt. Vẫn phải thỏa trạng thái chiến đấu, kẻ địch, tài nguyên và tương thích chỉ số đã nêu; không khẳng định mọi class có giá trị bằng nhau.
- **Rà ngân sách chỉ số:** GIỮ DEF/HP. Món bảo vệ tinh thần Epic giữ nền bền rộng khi bảo vệ Fear cao CD4 có điều kiện; không chỉ số nào tăng lượng giảm25 Fear cố định. Chỉ số hiện tại: DEF D(14,24); HP S(40,16).

### loom-of-last-breaths

**Artifact:** Loom of Last Breaths

- **Mục đích:** Biến lần hồi HP khẩn cấp vốn phù hợp thành cả cứu nguy tức thì lẫn bảo vệ trước đòn tiếp theo.
- **Tương thích thực tế/bằng chứng:** Heal/Mass Heal/Divine Descent của Acolyte và Lay on Hands/Vigil của Paladin thực hiện hồi HP thông thường thực tế. Healing Draught của Plague Doctor cũng có thể kích hoạt. Hồi HP Acolyte vốn tăng theo Fear người nhận; hồi HP Paladin tăng theo maxHP người thi triển, nên không cần bịa skill hồi HP.
- **Tình huống:** Acolyte dùng Mass Heal khi Knight và một caster mỏng đều dưới35%HP; item cứu nguy nên chọn người hợp lệ gần chết nhất, không mù quáng theo thứ tự slot đội.
- **Lợi ích tăng thêm:** Acolyte cấp60 G143 nhận37G từ phần tăng26% của item. Heal rank3 của họ là30+1.1*180=228 trước khuếch đại Fear/crit. Trên Knight H932, hồi cố định bổ sung112 và lá chắn93, tối đa205HP hiệu dụng thêm khi không lãng phí. Tethered Needle sẽ tạo khoảng80 lá chắn từ lần hồi228 đó nhưng không có112 hồi cố định.
- **Khác biệt khi cạnh tranh ô trang bị:** Half a Chalice lan một tỷ lệ/trung bình hồi HP không crit hiệu quả sang đồng đội bị thương khác. Loom tập trung cứu nguy/bảo vệ cố định vào người nhận gốc vốn đã bị thương nguy kịch.
- **Kết luận:** **SỬA ưu tiên mục tiêu:** chọn **tỷ lệ HP trước hồi thấp nhất** trong số người nhận gốc còn sống bắt đầu ở<=35% và thực sự nhận HP; hòa theo thứ tự đội. Giữ hồi12%HP cơ bản + lá chắn10%HP cơ bản/CD3/một lần kích hoạt mỗi hành động. Đây là cải thiện cứu nguy chính xác, không phải tài nguyên hay chuỗi hành động mới.

- **Kết luận sau rà soát:** ĐÃ SỬA / LÀM RÕ. Chọn người nhận gốc có tỷ lệ HP trước hồi thấp nhất trong các lần hồi thực tế đủ điều kiện, không phải slot đầu đội.
- **Cơ chế hiện tại:** Sau khi skill thực sự hồi HP cho người nhận trong đội bắt đầu lần hồi đó ở bằng hoặc dưới35%maxHP, chọn người đủ điều kiện có tỷ lệ HP trước hồi thấp nhất, hồi thêm12%HP cơ bản của họ và cấp lá chắn10%HP cơ bản của họ.
- **Rà phạm vi sử dụng:** Chuyên vai trò hồi HP: Acolyte, Plague Doctor và Paladin có hồi lặp lại thật; xét riêng mức tận dụng MAG.
- **Rà ngân sách chỉ số:** GIỮ MAG/HP. Healer cứu nguy cuối game cần hồi thường mạnh hơn và sống để thực hiện; hồi/lá chắn thêm cố định vẫn theo HP cơ bản người nhận, không theo các phần cộng này. Chỉ số hiện tại: MAG S(18,26); HP S(45,16).

### heart-of-the-furnace

**Cơ chế hiện hành:** [Heart of the Furnace](artifact-rework-1.3.0.vi.md#heart-of-the-furnace). Nội dung bên dưới ghi lại quy tắc cũ khi review.

**Artifact:** Heart of the Furnace

- **Mục đích:** Người tuyến trước tích áp lực từ sát thương thực tế và giải phóng phản ứng lửa dọn phòng.
- **Tương thích thực tế/bằng chứng:** Interpose của Knight và Defiance của Paladin thu hút đòn trực tiếp; Bone Breaker của Orc Brute thường và đòn nặng guard là nguồn thật. Knight L60 H932 khiến yêu cầu **một hành động duy nhất**15%H hiện tại là140HP thực tế, sau Defense đáng kể và mọi lá chắn. Tank hiệu quả có thể khiến nhóm địch thường hoàn toàn không đạt ngưỡng.
- **Tình huống:** Knight hấp thụ nhiều đòn vừa để bảo vệ caster. Tích lượng mất HP thực tế diễn đạt nhiệt tự nhiên; yêu cầu một đòn không lá chắn lớn bất thường lại thưởng cho giảm trừ kém và có thể khiến hiệu ứng đặc trưng nằm im.
- **Lợi ích tăng thêm:** Tại A134, mỗi lần xả lửa có87.1 chỉ số tấn công mỗi mục tiêu trước giảm trừ lửa; ba lần trong phòng có thể đóng góp261.3 mỗi mục tiêu ở các cửa sổ đủ điều kiện riêng. Đây là phần thêm ngoài gói A/DEF riêng của món, không lặp miễn phí skill class.
- **Khác biệt khi cạnh tranh ô trang bị:** Thorned Armor đáp trả hành động trực tiếp vào kẻ đánh; Ashbound Brooch yêu cầu trạng thái bất lợi và đáp một kẻ đánh. Furnace tích thương tổn cộng dồn lớn hơn và trả lợi ích trên nhóm địch.
- **Kết luận:** **SỬA:** tích lượng HP thực mất do sát thương trực tiếp thù địch qua các hành động trong phòng này; khi nhiệt tích đạt15%H và người mang sống sót, phát AoE lửa65%A, tiêu một trong3 lần phòng, trừ ngưỡng, tối đa một lần xả mỗi hành động thù địch. Giới hạn nhiệt dư lưu trữ bằng một ngưỡng nếu muốn tránh nạp trước nhiều lần xả. DoT, tự trả chi phí, mất lá chắn và sát thương đã hấp thụ không cộng nhiệt. Điều này tạo lợi ích thực cho tank phù hợp mà không ép họ nhận một đòn cỡ chí tử.

- **Kết luận sau rà soát:** ĐÃ SỬA / LÀM RÕ. Tích HP thực mất do sát thương trực tiếp thù địch qua các hành động tới15%H nhiệt, thay vì cần một đòn khổng lồ. Giữ3 lần bùng nổ/phòng hữu hạn, lửa65%A và nguồn kết thúc chuỗi.
- **Cơ chế hiện tại:** Tích lượng HP thực tế người mang mất do hành động trực tiếp thù địch thành Heat. Khi Heat tích trữ đạt15%H và người mang sống sót, tiêu lượng Heat đó để đánh mọi địch còn sống có thể chọn mục tiêu bằng65%A sát thương lửa.
- **Rà phạm vi sử dụng:** Không thấy yêu cầu chỉ một class trong điều kiện kích hoạt. Vẫn phải thỏa trạng thái chiến đấu, kẻ địch, tài nguyên và tương thích chỉ số đã nêu; không khẳng định mọi class có giá trị bằng nhau.
- **Rà ngân sách chỉ số:** GIỮ ATK/DEF. Attack hỗ trợ tấn công đấu sĩ thường, Defense hạn chế tổn thương khi tích Heat; bản thân nổ65%A vẫn theo A cơ bản. Chỉ số hiện tại: ATK S(18,28); DEF D(10,16).

### dead-kings-standard

**Cơ chế hiện hành:** [Dead King's Standard](artifact-rework-1.3.0.vi.md#dead-kings-standard). Nội dung bên dưới ghi lại quy tắc cũ khi review.

**Artifact:** Dead King's Standard

- **Mục đích:** Lần nhận đòn thay thành công của người bảo vệ tạo đợt khích lệ tấn công cho các thành viên còn lại.
- **Tương thích thực tế/bằng chứng:** Interpose rank3 của Knight kéo dài4 lượt từ cấp15 trở đi, trong khi CD3 của skill hỗ trợ bảo vệ duy trì. Passive Watchful của Knight là nguồn nhận đòn thay thật khác. Guardian Ember do người dùng thiết kế tạo thêm đường trang bị tương thích, nhưng không bắt buộc vì class đã có nhận đòn thay.
- **Tình huống:** Knight nhận thay đòn đơn mục tiêu của guard nhắm Mage. Rogue/Archer/Mage sau đó hưởng lợi trên hành động gây sát thương thông thường tiếp theo; buff item không cần đổi hành động đã xếp hay thêm lần hỗ trợ đệm.
- **Lợi ích tăng thêm:** Sát thương trực tiếp tiếp theo của mỗi thành viên khác nhận25%, hết hạn cuối vòng tiếp theo. Trong đội có hai người gây sát thương chủ động, mỗi người gây200HP thông thường, đó là100 sát thương thêm trước tương tác tổng hệ số; đây là ví dụ tính minh bạch, không phải sát thương đo được. Gói chỉ số thêm Defense theo ngân sách26% và16%HP cơ bản cho người mang.
- **Khác biệt khi cạnh tranh ô trang bị:** Signal Whistle thưởng cho skill thực sự giảm Fear trên một người nhận. Standard thưởng cho bảo vệ thể chất thực tế và khích lệ mọi thành viên khác. Nó không tự tạo xác suất nhận đòn thay.
- **Kết luận:** **GIỮ** với UI tương thích ghi rõ cần nhận đòn thay. AoE không phải nguồn nhận đòn thay. Không bảo đảm mọi đồng đội tấn công trước hết hạn; đội nhiều healer nên định giá thấp hơn.

- **Kết luận sau rà soát:** MỞ LẠI — cần mở rộng phạm vi. Nhận đòn thay tự nhiên chỉ có Knight; hiệu ứng giương cờ cho đội ở tier Epic bị khóa theo nó. Hướng trong phần rà phạm vi chưa phải cơ chế đã áp dụng.
- **Rà phạm vi sử dụng:** CẦN MỞ RỘNG. Nhận đòn thay tự nhiên chỉ có Knight; hiệu ứng giương cờ cho đội ở tier Epic bị khóa theo nó.
- **Rà ngân sách chỉ số:** GIỮ bộ độ bền bảo vệ: vai trò nhận thay hiện tại cần sống qua sát thương chuyển hướng. Thiết kế mở phạm vi riêng vẫn chưa chốt; xóa chỉ số không thay thế sửa hạn chế đó. Chỉ số hiện tại: DEF D(16,26); HP S(45,16).

### vessel-of-the-black-tide

**Cơ chế hiện hành:** [Vessel of the Black Tide](artifact-rework-1.3.0.vi.md#vessel-of-the-black-tide). Nội dung bên dưới ghi lại quy tắc cũ khi review.

**Artifact:** Vessel of the Black Tide

- **Mục đích:** Chuyển lần hạ gục có DoT phối hợp thành áp lực lên nhóm địch còn sống.
- **Tương thích thực tế/bằng chứng:** Poison Bomb của Rogue cung cấp Poison3 tick; Throwing Knives/Shuriken Storm của Ninja cung cấp Bleeding3 tick với xác suất kích hoạt thực tế, và Death Mark cấp Bleeding trên ultimate. Caster mang Vessel có thể thực hiện đòn kết liễu. Dơi Vampire Lord, Goblin Orc Chieftain và Skeleton Lich thực tế cung cấp quái phụ bên cạnh guard bền bỉ.
- **Tình huống:** Rogue (SPD20) áp Poison Bomb, Ninja (SPD16) áp được Bleeding, Mage (SPD10) kết liễu quái phụ chịu trạng thái khi guard còn sống. Combo khả dụng trong thứ tự hành động hiện có, dù lần áp không phải ultimate của Ninja có thể thất bại; item không bịa chuẩn bị chắc chắn.
- **Lợi ích tăng thêm:** Mage G189 cung cấp132.3 chỉ số tấn công poison mỗi mục tiêu còn lại cộng một lần PoisonI cơ bản2 tick. Hai lần trong phòng có thể tác động nhiều kẻ sống sót. Khi kẻ địch duy nhất cuối cùng chết không có người nhận tấn công; giới hạn này quan trọng trong trận chỉ có một boss.
- **Khác biệt khi cạnh tranh ô trang bị:** Ossuary Lantern cần Poison hoặc Bleeding và chỉ đánh một kẻ còn sống. Vessel cần cả hai, tác động lên nhóm và gieo Poison, nên thay đổi cách dọn trận thay vì chỉ là Lantern tăng số.
- **Kết luận:** **GIỮ** như Epic dành rõ cho trạng thái phối hợp/trận có quái phụ. Không quảng bá thành trang bị DoT phổ dụng hoặc khẳng định chuẩn bị chắc chắn. Mạng từ hiệu ứng kích hoạt Artifact mới không kích hoạt nó đệ quy, dù các nguồn hạ gục thông thường khác có thể.

- **Kết luận sau rà soát:** GIỮ. Độ phù hợp cụ thể và các giới hạn trên hỗ trợ cơ chế hiện tại; điều này chưa xác lập mức cân bằng số liệu cuối cùng.
- **Rà phạm vi sử dụng:** Người mang pháp sư có nhiều lựa chọn, nhưng đội phải tạo ĐỒNG THỜI Poison và Bleeding là điều kiện hẹp: Poison tự nhiên từ Rogue/Doctor cộng Bleeding thực từ Ninja. Nguồn ngoài có thể thay thế nhưng không bảo đảm rơi. Giữ như món combo đội hình cần chủ đích chọn; xem lại điều kiện xuất hiện trong phần thưởng thay vì gọi là dùng rộng.
- **Rà ngân sách chỉ số:** GIỮ Magic làm nền pháp sư tự nhiên cho sát thương/hồi thường giữa các kích hoạt giới hạn. Giá trị hành động thường vẫn tính trong ngân sách; proc theo G cơ bản không tăng từ Magic thêm này. Không xóa các hạn chế phạm vi hiện có. Chỉ số hiện tại: MAG S(20,28).

### clock-without-hands

**Cơ chế hiện hành:** [Clock Without Hands](artifact-rework-1.3.0.vi.md#clock-without-hands). Nội dung bên dưới ghi lại quy tắc cũ khi review.

**Artifact:** Clock Without Hands

- **Mục đích:** Đưa skill cooldown dài đã dùng trở lại sớm hơn một hoặc nhiều lượt thực sự có thể sử dụng, đồng thời trả lại một phần MP của phép hiện tại.
- **Tương thích thực tế/bằng chứng:** Mage có Lightning Storm CD3, Frost Lance CD3, Fire Pillar CD2; Knight có Engage CD4/Heavy ChargeCD3; Warlock có Bind Tongue CD4/Soul RendCD3. Cooldown nhân vật giảm cuối vòng, không phải khi bấm hành động khác.
- **Tình huống:** Mage dùng Lightning Storm vòng1; cooldown thành2 cuối vòng. Ở vòng2, Fire Pillar với Clock giảm Storm khác2->0, cho Storm khả dụng vòng3 thay vì vòng4. Ngược lại, giảm cooldown Mass Heal1->0 sau khi đã hành động trong vòng thường không mua được lượt dùng sớm hơn vì cuối vòng vốn đã xóa nó.
- **Lợi ích tăng thêm:** Điều kiện hồi chiêu có thể cho chọn Storm hợp lệ sớm hơn, không thêm hành động. Fire Pillar15MP hoàn4 theo làm tròn xuống30%, chịu ngân sách chung80%. Giữ MP S(25,20), không cộng SPD thêm.
- **Khác biệt khi cạnh tranh ô trang bị:** Executioner's Whetstone chỉ hồi cooldown của skill kết liễu sau mạng hạ gục. Quickcharge Rune chỉ hồi skill thực sự áp debuff. Clock dịch các cooldown dài khác đang chạy qua dùng phép thông thường.
- **Kết luận:** **SỬA điều kiện:** yêu cầu ít nhất một cooldown không phải ultimate khác đang hoạt động>=2 trước khi bắt đầu CD4 Artifact; vẫn giảm2 các cooldown khác đang hoạt động và hoàn30% chi phí thực hiện tại. Con số1->0 hiển thị sau hành động không đủ chứng minh tiết kiệm nhịp. Không khôi phục lượt dùng ultimate hoặc reset CD Artifact.

- **Kết luận sau rà soát:** ĐÃ SỬA / LÀM RÕ. Cần ít nhất một cooldown khác có thời điểm chọn tiếp theo thực sự sớm hơn (thường thời gian còn lại>=2); giữ giảm2 và hoàn30% chi phí thực tế.
- **Cơ chế hiện tại:** Sau khi người mang thực hiện skill tốn MP không phải ultimate, giảm mọi cooldown không phải ultimate khác đang hoạt động đi2 và hoàn30% chi phí MP thực tế của hành động đó.
- **Rà phạm vi sử dụng:** Không thấy yêu cầu chỉ một class trong điều kiện kích hoạt. Vẫn phải thỏa trạng thái chiến đấu, kẻ địch, tài nguyên và tương thích chỉ số đã nêu; không khẳng định mọi class có giá trị bằng nhau.
- **Rà ngân sách chỉ số:** GỌN LẠI. Giữ MP để trả nhiều lần dùng skill; bỏ SPD+2 thưởng nhịp chủ động thêm khỏi cơ chế vốn đã hồi CD skill khác và MP thực trả. Chỉ số hiện tại: MP S(25,20).

### crown-of-the-unburied

**Artifact:** Crown of the Unburied

- **Mục đích:** Thưởng việc giữ đồng hành qua số hành động tự nhiên của chúng hoặc để đồng hành nguy cấp hoàn tất vòng đời, thay vì thay thế để lấy bùng nổ miễn phí.
- **Tương thích thực tế/bằng chứng:** Goblin/Spirit/Golem/Imp của Summoner có maxActions3 trong `data/summons.json`. Shadow Clone của Ninja có maxActions2 và hành động cơ bản thông thường thực tế (`actionWeights.basicAttack=1`); không phải đơn vị thụ động không hành động. `combat.ts:expireSummonIfDone` kích nổ khi chết gốc một lần khi chết vì HP hoặc hết hành động; dọn dẹp cuối trận và thay thế vẫn phải bị loại.
- **Tình huống:** Spirit của Summoner hoàn tất lần hồi thứ ba trong trận guard khi còn địch khác; Crown thêm bùng nổ và lá chắn cho chủ. Clone của Ninja cũng rời đi tự nhiên sau2 hành động, cung cấp class phù hợp thực tế thứ hai.
- **Lợi ích tăng thêm:** Summoner L60 G145 cho130.5 chỉ số tấn công cộng87 lá chắn theo12%H. Ninja hiện G0 cho đòn tấn công bằng không dù có vòng đời thật. Đổi đòn thành90%P với loại sát thương phép khai báo rõ cho Ninja148.5 chỉ số tấn công và79 lá chắn, trong khi Summoner vẫn dùng G. Gói MAG vẫn hiệu quả hơn trên Summoner; Ninja có thể chủ động chọn công dụng kích hoạt/MP.
- **Khác biệt khi cạnh tranh ô trang bị:** Choirmaster's Baton định kỳ tăng sát thương/hồi summon gốc đã liệt kê và buff totem bằng nửa tỷ lệ trong1 lượt người mang với CD3; loại DoT và proc Artifact riêng có nguồn người mang này. Crown trả sau hoàn tất vòng đời. Thay thế/giải tán đồng hành không farm được nó. Nổ khi chết gốc của Clone vẫn xử lý bình thường; bùng nổ Crown tách riêng và kết thúc chuỗi.
- **Kết luận:** **SỬA hệ số:**90%P với sát thương **phép** rõ ràng, giữ lá chắn12%H/CD3 và các loại trừ chết/hết hạn. Không đổi loại phép đã khai báo chỉ vì P chọn Attack. Shadow Clone vẫn có hành động thông thường với Attack0; Baton nay có đường tăng sát thương nổ gốc có ý nghĩa riêng, không tăng tick Bleeding. Proc Crown giữ nguồn người mang và không được Baton tăng.

- **Kết luận sau rà soát:** ĐÃ SỬA / LÀM RÕ. Dùng90%P với loại phép rõ để Shadow Clone của Ninja có lợi ích vòng đời thật; Summoner vẫn hưởng gói chỉ số MAG đầy đủ hơn.
- **Cơ chế hiện tại:** Khi triệu hồi sở hữu chết do sát thương thù địch hoặc dùng hết hành động, đánh một địch hợp lệ với90%P sát thương khai báo rõ là phép và tạo lá chắn cho người mang bằng12%H.
- **Rà phạm vi sử dụng:** Vòng đời triệu hồi tự nhiên có ý nghĩa ở Summoner và Ninja; hệ số P giúp cả hai có lợi ích thật.
- **Rà ngân sách chỉ số:** GIỮ MAG/MP. Summoner dùng cả sức mạnh phép/summon và dự trữ dùng skill; Ninja dùng MP cùng hiệu ứng vòng đời theo P nhưng không dùng MAG. Bộ phối hợp có chủ đích, vẫn công bố mức tương thích một phần. Chỉ số hiện tại: MAG S(18,26); MP S(25,20).

## Ảnh chụp nguồn

Các mã hash này cho phép tái lập rà soát theo mã nguồn đã checkout. Chúng không phải cấu hình gameplay mới.

| Nguồn | SHA-256 |
|---|---|
| `data/classes.json` | `3c722ed29df4409b53b15d81a69be7bd03f090cad94c9b258edf4c4fad3b9f09` |
| `data/status-effects.json` | `63c601bfaaf8c541ea79a07da104b246d6ded6974c86757f109a53037c84cb32` |
| `data/summons.json` | `a75a9ab8ba862ae160c739b155a882cebc254dd16d8d65cb99b39c0a0e50fd1a` |
| `data/monsters.json` | `ca051d1b944f853602d1258e9d54896fe991b481167890e37a5bd9d58efea566` |
| `data/monster-skills.json` | `0b50aacf3f091c76a8ca9361780ff59b44881012cd27d21071949810c50d7776` |
| `data/monster-races.json` | `5c64000732a2add3238852e68a97f6913f8149750a04632cc86e3b0bc0ad54c2` |
| `data/balance-config.json` | `5f60810146ab74a32bcb6d89420e8c027d54ca112848e4c412783e870f13903a` |
| `data/level-growth.json` | `f9946d56dafae634f8c6a55ade6b84fb09f318fa3ebeb5aa06a68826cf47ffe9` |
| `data/growth-weights.json` | `7b9df02d4c7f39dd6d57af6aac80c409d2299ed0e60f311817dcb4a6bfbc6f2a` |
| `src/engine/combat.ts` | `968e4cecf92cd199d702ce504201c6007e49a962ed3bf3ef32c20a1f66b8066f` |
| `src/engine/resolver.ts` | `6f215210d5236b46ce4102c26947f47215cdfaf5334030f073cbcc1738e0170c` |
| `src/engine/interception.ts` | `455d420c8b62e1874ba4322be467cd3e2e9ecfaa93b847a766a91a8f925ba82b` |
| `src/engine/survival.ts` | `cbbecdabeef0fdec2e8d49a3fbdfd9dbce5e9bdcd340e9d7f2d01dd7f2bef451` |

## Phạm vi kiểm chứng còn lại

Mỗi ID hiện đã nhận phân tích mục đích/độ phù hợp/giá trị từ subagent theo yêu cầu. Spec đã tích hợp các sửa đổi đã áp dụng. Tám mục cần mở rộng phạm vi vẫn được ghi rõ phía trên; Sealed Retort và phụ thuộc đội hình Bleeding cần quyết định phạm vi rõ ràng. Sau các quyết định đó, phần còn lại là triển khai gameplay rồi so sánh engine với seed cố định và playtest nhiều phòng thực tế để đo tần suất kích hoạt, hao mòn, cạnh tranh slot và cân bằng. Báo cáo này không tuyên bố đã thử trực tiếp, cải thiện tỷ lệ thắng, tính hữu ích phổ dụng hoặc mức cân bằng số liệu cuối cùng.
