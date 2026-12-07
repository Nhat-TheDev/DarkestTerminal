# Làm lại Artifact — Đề xuất thiết kế 1.3.0

Bản dịch tiếng Việt của [artifact-rework-1.3.0.md](artifact-rework-1.3.0.md). Giữ nguyên tên riêng và định danh để đối chiếu với game.

Trạng thái: đã duyệt tám món chuyên build. Đang triển khai gameplay và đo cân bằng.
Tài liệu này không thay đổi item, Ability, tỷ lệ rơi, dữ liệu lưu hoặc hành vi chiến đấu đang được phát hành.
Liên quan: [quy tắc Artifact hiện tại](../gameplay-decisions/07-items-artifacts.md),
[chiến đấu](../gameplay-decisions/04-fear-combat.md),
[Ability](../gameplay-decisions/11-abilities.md),
[hướng dẫn phát triển](../developer-guide.md),
[báo cáo review gameplay đầy đủ từng món](artifact-review-1.3.0.vi.md),
[lò rèn sau boss](artifact-forge-1.3.0.vi.md).

<!-- docs:intent-begin -->
Mọi giá trị trong đề xuất này đều là giá trị thiết kế dự kiến, không phải bản sao số liệu JSON đã phát hành.
Khi triển khai, danh mục và cấu hình cân bằng trở thành nguồn số liệu chuẩn;
thay danh mục số liệu trong đề xuất bằng tài liệu sinh tự động hoặc lưu trữ đề xuất làm tham chiếu.

## Phạm vi và kết quả dành cho người chơi

Việc trang bị Artifact phải tạo ra thay đổi sức mạnh dễ nhận thấy, đồng thời cho người chơi lý do thay đổi
cách chọn skill, ưu tiên mục tiêu và đội hình trong một hành trình. Giữ nguyên giai đoạn ra lệnh chung cho cả đội,
thực thi theo SPD, chết vĩnh viễn và ba ô Artifact cá nhân hiện tại.

Danh mục đang phát hành có 59 món: 12 Common, 21 Rare, 18 Unique và 8 Epic; 27 món chỉ có
hiệu ứng tăng chỉ số. Làm lại toàn bộ món hiện có, không đổi ID; thêm 42 món.
Danh mục 101 món sau điều chỉnh gồm 18 Common, 36 Rare, 33 Unique và 14 Epic. Giữ nguyên
các phần thưởng event, tham chiếu trong cốt truyện, giới hạn nguồn nhận và quy tắc bắt buộc trang bị/tháo bỏ hiện có.
Có tám món Cursed: bốn Rare, ba Unique và một Epic. Lời nguyền phải được hiển thị
trước khi trang bị và tuân theo hành vi bắt buộc trang bị, tháo bỏ hiện tại.

Không thêm tiền tệ, loại ô trang bị, thưởng bộ Artifact, nâng cấp vĩnh viễn tài khoản hoặc nút chủ động dùng Artifact. Nâng Tempered+1 theo từng bản sao trong run được quy định riêng ở đề xuất Forge liên kết; bậc0 vẫn là danh mục này.
Không thay đổi dữ liệu Ability, quy tắc mở khóa hoặc ý nghĩa của hiệu ứng cũ. Cơ chế chọn phần thưởng
là đề xuất riêng: đợt làm lại này giữ số lượng phần thưởng và đường cong độ hiếm/nguồn nhận hiện tại.

## Quy ước sức mạnh và tăng trưởng

- Artifact có thể chỉ chỉ số, chỉ cơ chế hoặc kết hợp có chủ đích. Bộ chỉ số thường trực có thể
  gồm một, hai hoặc ba chỉ số bổ trợ; không có quy tắc ép một chỉ số hoặc mọi cơ chế phải
  kèm chỉ số. Mỗi món dùng chung một ngân sách sức mạnh; cơ chế có kích hoạt phải có giới hạn.
  Không bịa thêm proc cho món chỉ số vốn đã có vai trò hợp lý.
  Giới hạn và hình phạt liên tục của lời nguyền là sự đánh đổi, không phải lợi ích kích hoạt độc lập.
- Chỉ số cộng thêm chính tính từ chỉ số cơ bản theo class và cấp độ, không tính Artifact, Ability,
  trạng thái, phước lành tôn giáo và Exhausted. Không tính một phần thưởng dựa trên một phần thưởng khác.
- `A`, `G`, `H`, `M` lần lượt là Attack, Magic Power, HP tối đa và MP tối đa cơ bản.
  `P = max(A,G)`; đòn dùng P mặc định là vật lý khi A >= G, ngược lại là phép,
  trừ khi định nghĩa chỉ rõ loại sát thương khác. Loại fire, poison hoặc loại khác được khai báo rõ
  luôn được ưu tiên; chọn P làm chỉ số tính hệ số không ghi đè loại sát thương đã khai báo.
  `SPD` là mức cộng/trừ tốc độ cố định; tốc độ không tăng theo phần trăm.
- Với ATK/MAG/HP/MP, `S(flat,percent)` cộng `max(flat, round(base * percent / 100))`.
  `-S` trừ đi cùng độ lớn đó. Nếu chỉ số tấn công cơ bản bằng không, phần S tương ứng
  cũng bằng không: trang bị không biến class vật lý thành pháp sư hoặc ngược lại. Ngưỡng tối thiểu HP/MP
  theo quy tắc nhân vật thông thường; đề xuất HP tối đa có ngưỡng tuyệt đối là 1 sau mọi hình phạt.
- Với DEF, `D(flat,percent)` cộng `max(flat, round(baseDefense * percent / 100))`. Phần trăm chỉ dựa trên Defense cơ bản.
- Ví dụ: Iron Gauntlet cho +8 khi Attack cơ bản là 40; cho +30 khi Attack cơ bản là 150.
  Heart of Stone chỉ dùng Defense cơ bản: với Defense cơ bản 60, giá trị lớn hơn giữa 10 cố định và 22,5% (13,5) là +13,5 Defense.
- Nhiều phần cộng chỉ số dương từ Artifact tính cộng trên cùng chỉ số cơ bản. Các phần âm trừ
  riêng. Trang bị tăng HP/MP tối đa không làm tăng HP/MP hiện tại;
  giảm mức tối đa sẽ giới hạn HP/MP hiện tại theo mức mới. Thay trang bị không tạo hồi phục.
- Bộ chỉ số thường trực và sức mạnh cơ chế kích hoạt dùng chung ngân sách sức mạnh tổng thể.
  Độ hiếm phản ánh tổng giá trị thực tế, không chỉ số dòng hiệu ứng. Unique là tên độ hiếm sẵn có,
  không có nghĩa món đó chỉ xuất hiện một lần trong hành trình.
- Cộng SPD đặc biệt mạnh trong chiến đấu hai giai đoạn. Tổng SPD thường trực dương từ Artifact
  giới hạn +6 trên mỗi người mang, sau đó áp dụng các mức trừ SPD từ Artifact.
  SPD từ Ability, skill, trạng thái và class giữ nguyên cách hoạt động hiện tại.

### Lựa chọn bộ chỉ số

Lượt này rà đủ101 mục:27 món bỏ toàn bộ bộ chỉ số tĩnh,6 món được gọn lại và68 giữ bộ trước đó, gồm Second-Hand Dial vốn đã không có chỉ số. Kết quả là28 món chỉ cơ chế và73 món có bộ chỉ số tĩnh. Tổ hợp hai/ba chỉ số vẫn là lựa chọn có chủ đích, với Armor of Wholeness giữ ATK/DEF/HP. Không có chỉ tiêu ép đổi cơ chế sẵn có thành món chỉ chỉ số. Báo cáo đầy đủ ghi quyết định và lý do từng món.

Chỉ số phải hỗ trợ hành động thường dự định, dự trữ tài nguyên, điều kiện sống sót hoặc nền sức mạnh có chủ đích. Bỏ phần cộng không liên quan hoặc đi ngược thời điểm của món; giữ tổ hợp bổ trợ hữu ích và hình phạt lời nguyền thực. Công thức proc A/G/H/M theo chỉ số cơ bản: bỏ chỉ số không trực tiếp giảm các thành phần đó nhưng vẫn giảm đầu ra/độ bền thường và có thể đổi ngưỡng/trần theo HP/MP tối đa trang bị. Không coi sức mạnh bị bỏ là miễn phí về số học.

Bộ chỉ cơ chế mới là phương án thiết kế, chưa được chứng minh ngang giá trị. Không thêm chỉ số không liên quan trở lại chỉ để che cơ chế yếu, cũng không tự động xóa nền cần thiết của kích hoạt nhỏ/hiếm. Purse, Vigil Cloth, Linen Wrist Wrap, Baton và Sealed Retort giữ bộ chỉ số vì lý do nền sức mạnh riêng trong review. Giữ độ hiếm, công thức và giới hạn cơ chế theo phạm vi đã duyệt.

## Chính xác hai kiểu giới hạn kích hoạt

Chỉ số thường trực, cờ cốt truyện, nội tại liên tục về sát thương/giảm sát thương/nới giới hạn và bất lợi liên tục
không có bộ đếm kích hoạt. Giảm sát thương DoT cốt lõi của Festering Reliquary là nội tại như vậy,
không phải kiểu giới hạn kích hoạt thứ ba.
Mỗi lợi ích kích hoạt thuộc đúng một trong hai kiểu dưới đây. Guardian's Unburnt
Ember và Oathkeeper's Buckle còn giới hạn số lần hữu hạn trong phòng ở mức một lần mỗi vòng đấu;
đây là cổng thời điểm trong kiểu giới hạn theo phòng, không phải lượt sử dụng được nạp lại riêng. Không thêm
giới hạn tổng số lần riêng cho mỗi trận chiến.

| Kiểu | Dữ liệu | Ý nghĩa | Ví dụ |
|---|---|---|---|
| Giới hạn theo phòng | `mode: roomUses`, `maxUses: 1..3` | Số lần kích hoạt hữu hạn cho người mang và ID Artifact này trong phòng | Gây Poison, 3 lần/phòng |
| Hồi chiêu theo lượt người mang | `mode: ownerTurnCooldown`, `turns: 1..4` | Có thể kích hoạt lại khi hết hồi chiêu và thỏa điều kiện | Phản kích, CD 2 lượt người mang |

### Định danh phòng và đặt lại

Phòng là phiên bản phòng thực tế trên tầng được sinh ra, không phải vòng đấu, đợt quái hoặc phiên chiến đấu.
Khóa theo dõi gồm ID phiên bản tầng, ID phòng, ID người mang, ID Artifact và khóa quy tắc. Vòng đấu mới
không nạp lại số lần. Bắt đầu trận khác, chuyển giai đoạn/thanh HP boss, mở màn hình xem,
lưu hoặc tải không nạp lại số lần. Quay lại phòng đã ghé sẽ khôi phục trạng thái đã lưu,
không cấp lượt dùng mới. Chỉ phiên bản phòng thực sự mới bắt đầu với số lần đầy đủ.

Mọi điều kiện chiến đấu trong danh mục cần đang có trận chiến, trừ phần thưởng thắng trận được chỉ rõ và
quy tắc Satiety/hồi HP khi hoàn tất phòng của Traveler's Ration. Vào phòng yên bình
không thể kích hoạt hồi phục chiến đấu. Phần thưởng thắng trận chỉ xảy ra khi thực sự thắng
trong phòng đó. Các bản sao cùng món dùng chung số lần theo phòng và CD; chỉ số thường trực
vẫn cộng dồn. Tháo/trang bị lại một bản sao không xóa bản ghi trong phòng.

### Đồng hồ hồi chiêu

Một lượt là một lượt theo lịch của người mang, không phải cả vòng đấu hoặc lượt đơn vị khác.
Gọi T là số lượt theo lịch của người mang đã bắt đầu trong phòng hiện tại. Khi kích hoạt thành công,
ghi `readyAtOwnerTurn = T + cooldownTurns`; có thể kích hoạt lại khi T đạt giá trị đó.
Mọi món đều sẵn sàng ở phòng mới; không cấp hiệu ứng chỉ vì món đã sẵn sàng.

Ví dụ: kích hoạt CD 2 trong lượt 1 của người mang sẽ sẵn sàng lại ở lượt 3. Kích hoạt CD 2
sau lượt 1 nhưng trước lượt 2 cho kết quả tương tự. CD 4 kích hoạt trong lượt 1
sẵn sàng ở lượt 5. Đầu lượt, tăng đồng hồ trước khi kiểm tra các điều kiện đầu lượt.
Lượt mất vì Stun hoặc Fear vẫn tăng đồng hồ; proc bổ sung, lượt triệu hồi hoặc hiệu ứng item
thì không. Không thể kích hoạt CD hai lần tại cùng giá trị đồng hồ. Đóng băng đồng hồ ngoài chiến đấu;
trận mới trong cùng phòng giữ T và thời điểm sẵn sàng. Phòng mới bắt đầu sẵn sàng,
phòng đã ghé khôi phục đồng hồ cũ. Người mang chết thì đồng hồ và lợi ích dừng lại.

Artifact không thể giảm CD của chính nó hoặc Artifact khác. Hiệu ứng danh mục ghi giảm
'hồi chiêu skill' chỉ tác động skill nhân vật. Mỗi quy tắc kích hoạt chọn một kiểu giới hạn;
không kết hợp `maxUses` với `cooldownTurns` trên cùng quy tắc.

### Tiêu hao lượt dùng và lợi ích chờ thực thi

Điều kiện không đạt, hành động bị hủy, thiếu mục tiêu hợp lệ hoặc hồi HP/MP/cấp lá chắn hoàn toàn lãng phí
đều không tiêu lần dùng theo phòng hoặc bắt đầu CD. Kiểm tra trước, giữ chỗ một lần kích hoạt, rồi xác nhận
đồng thời với hiệu ứng trong một giao dịch nguyên tử. Gán trạng thái bị kháng vẫn tiêu lần kích hoạt: lần thử
đã xảy ra. Điều chỉnh sát thương chỉ tiêu khi thực sự gây mất HP, trừ khi món ghi rõ
'xác nhận thực thi'. Xác định kết quả trúng đòn một lần; không roll lại để kiểm tra điều kiện. Chi phí và giảm chi phí luôn chốt khi thực thi, không phải lúc xếp lệnh.

Sự kiện hoàn tất phòng duy nhất không được phát lại dù lợi ích bị lãng phí; giao dịch xử lý phòng
là căn cứ quyết định, kể cả Traveler's Ration khi đầy HP.
Một lần kích hoạt gồm nhiều thành phần có thể chỉ áp dụng một phần: tiêu lượt nếu ít nhất một lợi ích có tác dụng thực tế,
hoặc đã thử gán trạng thái hợp lệ. Nếu mọi thành phần đều lãng phí, không tiêu gì.
Buff chờ hành động sau tiêu lượt dùng hoặc bắt đầu CD ngay khi được chuẩn bị. Khi nhận lợi ích sau đó,
vẫn là cùng lần kích hoạt, không có bộ đếm thứ hai. Buff đang chờ không được cộng dồn hoặc
làm mới bởi cùng ID Artifact. Trừ khi một mục ghi khác, buff 'hành động kế tiếp' tồn tại đến hết
hành động hoàn thành kế tiếp của người mang; nếu hành động đó không hợp lệ thì buff hết hạn. Bỏ lượt
không tính là hành động hoàn thành. Không thể vừa chuẩn bị vừa tiêu buff từ cùng hành động nguồn.

Khi phòng được xử lý xong, xóa buff đang chờ. Số lần đã dùng vẫn lưu cho phòng đó.
Lá chắn không được mang vĩnh viễn sang giai đoạn khác; xóa khi rời trận và rời phòng, không đặt lại
số lần dùng. Nhiều trận trong cùng phòng có thể dùng số lần còn lại, không nạp lại lần đã tiêu.

## Quy tắc xử lý

- Hành động trực tiếp của người mang là skill thường, đánh thường hoặc ultimate của họ, không gồm item,
  hành động triệu hồi, đòn nội tại, phản kích, DoT và sát thương Artifact. Skill tốn MP phải thực sự tiêu
  lượng MP dương. Xác định vai trò skill theo hiệu ứng đã xử lý và kết quả thực tế, không theo
  nhãn chung 'không gây sát thương'. Sát thương gián tiếp như xúc xắc, lệnh điều khiển và triệu hồi không được
  nhầm là hỗ trợ chỉ vì không có hiệu ứng `damage` ở cấp ngoài cùng.
- Điều kiện phép/vật lý của Artifact theo ngữ cảnh `isMagic` của từng hit thực tế,
  gồm ghi đè theo mỗi viên xúc xắc của Jester, không chỉ theo tên nguyên tố. Đòn lightning/holy tính theo
  Attack không tự động là đòn tính theo phép. Sát thương lai theo cờ thực tế của hit;
  chuẩn hóa cờ/hiệu ứng trước khi kiểm tra điều kiện Artifact. Dấu đánh và tooltip
  phải thể hiện sát thương tính theo phép hợp lệ, không hứa mọi đòn nguyên tố đều đạt điều kiện.
  Skill có nhánh đồng đội và kẻ địch chỉ xét hiệu ứng thực thi lên mục tiêu đã chọn:
  Purify dùng lên đồng đội không phải hành động gây sát thương chỉ vì nhánh kẻ địch có sát thương.
- 'Trong tầm' trong thiết kế này nghĩa là tập kẻ địch còn sống và có thể chọn làm mục tiêu của người chơi hiện tại,
  theo `livingTargetableMonsterRefs`; không thêm hàng trước/sau, vị trí liền kề hoặc khóa cận chiến với tuyến sau
  cho người chơi. Trọng số attackRange của quái và trạng thái không thể chọn mục tiêu giữ nguyên ý nghĩa.
- Một hành động có thể có nhiều hit/mục tiêu. Trừ khi được ghi rõ khác, một lần kích hoạt quy tắc
  chọn mục tiêu đầu tiên đạt điều kiện theo thứ tự thực thi và xử lý một lần cho cả hành động.
  AoE/nhiều hit không nhân số lần hồi phục hoặc điều chỉnh sát thương. Buff áp dụng trực tiếp có thể tác động mọi
  hit của hành động/mục tiêu đã chọn như mô tả, nhưng tổng cộng chỉ tiêu một lần.
- Chụp điều kiện HP/trạng thái ngay trước hit liên quan, hoặc trước khi chốt thực thi hành động
  nếu mục đó yêu cầu. 'Đã bắt đầu lượt' nghĩa là lượt theo lịch đã bắt đầu, kể cả lượt
  bị Stun hoặc mất vì Fear. Không món nào thay đổi thứ tự vòng đấu đã chốt hoặc thêm hành động.
- Sát thương, hồi phục, gán trạng thái và giảm Fear từ Artifact là hiệu ứng kết thúc chuỗi kích hoạt. Tự gây DoT và
  lây sang địch của Festering Reliquary là cùng một lần kích hoạt liên kết được chỉ rõ, không phải
  ngoại lệ chung cho quy tắc kết thúc chuỗi proc. Ngoài callback tự gán trong gói hiệu ứng đó, chúng không thể mở
  chuỗi proc Artifact, nội tại class hoặc Ability khác. Điều chỉnh trực tiếp tăng cường skill thường,
  skill vẫn thực hiện các hook thông thường đúng một lần; thông tin nguồn phân biệt các trường hợp này.
- Đòn N% A/G/P dùng phần trăm chỉ số cơ bản đó làm thành phần sức tấn công, sát thương cố định bằng không.
  Không chí mạng, bỏ qua roll đánh hụt do Fear của người mang, đồng thời tuân theo phòng thủ theo loại sát thương,
  tầm, shell, miễn nhiễm, không thể chọn mục tiêu và thanh HP boss thông thường. Phản sát thương trả lại tỷ lệ
  HP thực mất được chỉ định, không giảm Defense lần thứ hai và không phản tiếp.
- Né chắc chắn một hit và đòn đánh trả đang chờ của Phantom Step là một lần kích hoạt gồm nhiều thành phần,
  không phải sự kiện né ngẫu nhiên thường để kích hoạt đệ quy bộ lắng nghe Artifact. Resonance
  chỉnh hành động thường sẵn có; Baton chỉnh sát thương/hồi trực tiếp và
  buff totem đã liệt kê, loại trừ đầu ra định kỳ/trạng thái. Hook nguồn bình thường vẫn chạy một lần; không bộ điều chỉnh nào
  tạo hành động thứ hai hoặc nhận thêm một chi phí MP lần nữa.
- DoT không kích hoạt on-hit/hút máu/phản kích. Bộ lắng nghe cái chết được chỉ rõ là xét mọi nguồn có thể quan sát
  kill từ skill thường, DoT, triệu hồi, nội tại và Ability, trừ kill từ proc Artifact kết thúc chuỗi.
  Chuyển thanh HP/giai đoạn boss không phải kẻ địch chết. Người mang chết không tạo lợi ích mới.
- Poison I, Bleeding và Burning dùng quy tắc nhóm trạng thái/cấp/stack/kháng hiện tại. Thời hạn
  đếm các mốc tick DoT/HoT đầu vòng đấu trong tương lai. resolveRound xử lý DoT/HoT hiện có
  trước khi các đơn vị theo lịch thực thi; trạng thái gán trong lượt một đơn vị tick lần đầu vào
  đầu vòng đấu kế tiếp, không phải cuối vòng vừa gán. Điều chỉnh chỉ số vẫn tick cuối vòng;
  trạng thái đặc biệt giữ thời điểm chụp theo lượt đơn vị hiện tại. Không hạ cấp trạng thái mạnh hơn
  đang có. Xóa Bleeding để cộng sát thương phải kiểm tra hit hợp lệ trước và
  xóa một stack một cách nguyên tử; đánh hụt, miễn nhiễm và hit chỉ chạm lá chắn không tiêu stack.
- Kẻ địch phụ là kẻ địch khác trong tầm và có thể chọn, có tỷ lệ HP hiện tại thấp nhất,
  sau đó theo thứ tự cuộc chạm trán, trừ khi ghi rõ chọn ngẫu nhiên. Đồng đội hòa điều kiện thì theo thứ tự đội. 'Khác'
  loại trừ người mang; không có mục tiêu thì không tự chuyển sang bản thân. Ngẫu nhiên dùng RNG của engine đã lưu.
- Lá chắn là hấp thụ sát thương HP từ địch tạm thời sau giảm sát thương, kể cả DoT; không dùng để trả
  hiến tế, hao hụt sinh tồn hoặc chi phí tự gây. Thông thường tổng lá chắn tối đa bằng 30% HP cơ bản của người nhận; Cracked Bloodstone
  chỉ ghi đè giới hạn này cho phần cấp lá chắn của chính nó theo mô tả riêng.
  Hấp thụ lá chắn không phải hồi HP hoặc mất HP. Theo dõi đóng góp theo nguồn dù
  UI hiển thị một tổng. Lá chắn triệu hồi dùng HP tối đa cơ bản của đơn vị đó lúc sinh ra.
- Lượng hồi HP/sát thương HP thực tế của skill thường không tính hồi dư hoặc sát thương vượt HP còn lại. Hồi HP Artifact
  không kích hoạt lại bộ lắng nghe hồi HP bằng skill. Ý nghĩa nguồn hiệu ứng cũ của Ability giữ
  nguyên. Tick trạng thái có nguồn Artifact mới giữ thông tin nguồn qua gộp trạng thái và lưu game.
- Làm mới trạng thái không cộng dồn giữ nguồn của phiên bản đang quyết định sức mạnh, trừ khi bị thay bằng cấp
  mạnh hơn. Bleeding giữ nguồn cho từng stack; chia sát thương tick thực theo trọng số sát thương
  các stack đóng góp, làm tròn sao cho đúng tổng. Tick hỗn hợp gây chết chỉ đủ điều kiện cho bộ lắng nghe
  cái chết mọi nguồn khi phần đóng góp không phải Artifact làm mất lượng HP dương.
- Đánh giá các kích hoạt đồng thời từ cùng ảnh chụp sau hành động, giữ chỗ các hiệu ứng hợp lệ, rồi xử lý
  theo thứ tự đội và ô trang bị. Bỏ qua mục tiêu đã mất tính hợp lệ, không đổi mục tiêu;
  lần kích hoạt đã giữ chỗ vẫn bị tiêu. Hiệu ứng toàn đội cùng ID gộp theo sự kiện nguồn, không theo phòng.
- Các phần cộng sát thương trực tiếp dương từ Artifact cộng lại tối đa +100%; sau đó cộng hình phạt có dấu và
  giới hạn hệ số tối thiểu bằng không. Các phần giảm sát thương trực tiếp từ Artifact kết hợp nhân, tối đa
  40%. Công thức sát thương/giảm sát thương không từ Artifact giữ nguyên.
- Cộng giảm chi phí Artifact tối đa 45%, thêm phần tăng chi phí Artifact, rồi áp dụng giảm giá và làm tròn
  chi phí cuối lên, tối thiểu 1 cho skill vốn tốn MP dương. Giữ giai đoạn xử lý hiện tại của
  điều chỉnh chi phí không từ Artifact. Xem trước, giữ chỗ và thực thi dùng đúng cùng hàm đó.
- Giảm CD khi gán phải giữ CD dương của skill ít nhất là 1; giảm CD skill
  đang chạy có thể xuống 0. Không khôi phục lượt ultimate, thêm hành động hoặc giảm CD Artifact.
- Hồi CD skill sau hành động phải làm skill có thể chọn sớm hơn ở giai đoạn ra lệnh hợp lệ kế tiếp
  mới tính là lợi ích. CD skill thường giảm cuối vòng; giảm remaining1 xuống0 cho đơn vị đã hành động
  không tiết kiệm lượt có thể chọn tiếp theo, vì CD tự nhiên đã về0
  trước giai đoạn ra lệnh kế tiếp. Proc không có lợi ích nào khác như vậy không tiêu CD/lượt dùng Artifact.
  Quy tắc này áp dụng cả giảm skill vừa dùng và skill khác, kể cả giảm từ Ability cũ
  đã khiến CD thực tế còn1. Giữ lượng giảm và cách chọn skill đã yêu cầu;
  không chuyển sang skill không liên quan chỉ để tìm lợi ích.
- Không có hạn mức hồi phục bổ sung theo trận. Hồi phục giới hạn theo phòng dừng khi
  hết số lần; hồi phục theo CD có thể lặp lại trong trận dài với nhịp đã ghi. Đo xem
  việc chờ hồi phục có lấn át áp lực địch/Fear đang diễn ra không. Chỉnh lượng,
  điều kiện hoặc CD trong 1-4 lượt, không âm thầm thêm kiểu giới hạn tổng lần thứ ba.

## Bản sắc riêng trong cùng độ hiếm

Mỗi cặp cùng tier phải khác nhau ở quyết định chiến thuật: hành động kích hoạt, mục tiêu chịu tác động,
chuyển đổi tài nguyên, cửa sổ thời điểm hoặc đánh đổi rõ ràng. Chỉ đổi lượng, màu độ hiếm,
lời mô tả hoặc tên là chưa đủ. Chỉ khác số chỉ số thường trực không biện minh cho một món mới.
Không tạo chuỗi Common/Rare/Unique/Epic dùng cùng quy tắc rồi tăng phần trăm.

Ví dụ phân biệt có chủ đích:

| Các món | Vai trò khác nhau |
|---|---|
| Iron Gauntlet / Sharp Claw / Chipped Cleaver | Duy trì áp lực vật lý / tạo Bleeding / lan sát thương từ kill đánh thường sang mục tiêu khác |
| Charm of Life / Stone of Endurance | Lá chắn khẩn cấp hữu hạn / tự hồi HP trễ có thể lặp lại |
| Small Mana Gem / Ring of Focus | Hoàn một phần MP thực sự tiêu cho skill / dùng số lần hữu hạn trong phòng để hồi qua đánh thường |
| Thorned Armor / Warden's Key / Oathkeeper's Buckle | Phản kích người tấn công / giảm sát thương khi nhận thay / cấp lá chắn cho người mang aggro cao nhất khi đồng đội bị thương |
| Venomous Dagger / Surgeon's Hook / Grave Salt Vial | Gán Poison / kéo dài Bleeding và cho cá nhân gán stack thứ sáu / xóa buff thường nằm trong danh sách cho phép, không cần Poison |
| Quickcharge Rune / Executioner's Whetstone / Second-Hand Dial | Tái dùng skill debuff đã gán thành công / chỉ hồi CD skill vừa kết liễu / tăng sát thương lên địch nhanh hơn và địch vừa tấn công mình |
| Guardian's Scale / Mirrored Buckle | Tăng Defense sau mất HP / tái tạo lá chắn vỡ, không đổi sang HP |
| Bloodthirsty Blade / Half a Chalice | Tiêu thời hạn Bleeding tương lai để bảo đảm tự hồi phục / chia hồi HP hiệu quả không chí mạng từ skill sang đồng đội bị thương khác |

## Quyết định tier và vai trò hiển thị cho người chơi

Độ hiếm dựa trên sức mạnh, độ tin cậy và ảnh hưởng lên build của gói hiệu ứng hiện tại, không dựa vào
vị trí cũ hoặc chia đều số món giữa các tier. Đây là quyết định tier thiết kế, còn phải đối chiếu
bằng đo cân bằng có seed; xác suất độ hiếm theo nguồn giữ nguyên. Phần thưởng cố định theo danh tính món
vẫn cho cùng món dù độ hiếm đề xuất thay đổi.

| Artifact | Tier thiết kế trước | Tier thiết kế hiện tại | Cơ sở |
|---|---|---|---|
| Guardian's Unburnt Ember | Rare | Unique | Kết hợp tự động nhận sát thương thay đồng đội, hồi phục sau hit và giảm Fear thành một cơ chế bảo vệ |
| Runner's Ankle Cord | Rare | Unique | Tạo đà Attack/Speed kéo dài cả trận từ các kill phù hợp |
| Surgeon's Hook | Rare | Unique | Vừa cho phép stack Bleeding thứ sáu riêng theo nguồn, vừa kéo dài nhóm trạng thái |
| Knotted Red Thread | Common | Rare | Hủy chắc chắn lần gán có hại thay vì chỉ cộng một ít cơ hội kháng |
| Iron Heel | Common | Rare | Giảm sát thương cả hành động có thể lặp lại, hợp tank chủ đích đi chậm |
| Scholar's Insight | Unique | Rare | Hồi MP đồng đội hữu hạn, giới hạn theo chi phí thực trả, là tiện ích hỗ trợ |
| Vigil Cloth | Unique | Rare | Hỗ trợ tinh thần hữu hạn cho một người, bổ sung vào hồi HP hiệu quả |
| Fused Twin Coins | Epic | Unique | Phối hợp tập trung mục tiêu cho bảo vệ/hồi phục theo cặp, chưa định hình cơ chế cả đội |
| Covenant of Ashes | Epic | Unique | Tăng sát thương/hồi HP hữu hạn khi Faith thấp là chuyên môn hóa |
| Festering Reliquary | Unique | Epic | Tự nhiễm mỗi lượt, lây chắc chắn cho địch hợp lệ và giảm DoT liên tục tạo cơ chế định hình build |

Danh mục sau điều chỉnh có 18 Common, 36 Rare, 33 Unique và 14 Epic, với tám món Cursed
chia thành bốn Rare, ba Unique và một Epic. Không đổi tên hoặc ID hiện có trong các thay đổi này.

### Giao thoa có ý nghĩa và trùng cơ chế

Chia sẻ nhóm build là có chủ đích; quyết định chơi giống nhau rồi chỉ đổi con số thì không.

| Cặp | Quyết định được phân biệt có chủ đích |
|---|---|
| Vampiric Fang / Bloodthirsty Blade / Heavy Guilt | Hồi một phần sát thương trực tiếp tức thời / tiêu thời hạn vết thương để hồi cố định đầy đủ / nhận bớt Fear sắp vào đồng đội để ngăn vượt ngưỡng |
| Red Glass Ampoule / Bloodthirsty Blade | Chỉ tiêu một stack khi cùng hit đã roll trở thành đòn kết liễu / chỉ tiêu một tick thời hạn khi tự hồi được trọn lượng cố định; không món nào trả tài nguyên cho lợi ích lãng phí |
| Featherweight Boots / Phantom Step | Đầu tư lợi thế SPD để gây sát thương / né chắc chắn một hit và đánh trả; không cần trang bị né ngẫu nhiên |
| Second-Hand Dial / Hourkeeper's Eye | Sát thương nền cá nhân cộng trả đũa địch nhanh/vừa đánh mình / mở mục tiêu cho sát thương trực tiếp tiếp theo của cả đội |
| Resonant Tuning Fork / Stormglass Orb | Phép diện rộng chuẩn bị cửa sổ nối đòn chỉ dành cho phép / hành động phép tốn MP tạo ngay đòn lightning |
| Resonant Tuning Fork / Hourkeeper's Eye | Một hành động phép sau đó cho mỗi địch có dấu / dễ tổn thương kéo dài trước mọi sát thương trực tiếp nhờ hành động muộn |
| Choirmaster's Baton / Crown of the Unburied | Định kỳ tăng sát thương skill/đánh thường/nổ và hồi trực tiếp, buff totem hưởng nửa tỷ lệ / tạo lợi ích riêng có nguồn người mang khi summon chết hoặc hết hạn |
| Grave Salt Vial / Worn Chalk Stub | Xóa buff địch thường nằm trong danh sách cho phép / hồi CD skill đồng đội sau tẩy trạng thái thực sự |
| Warrior's Necklace / Iron Gauntlet | Nhận hit từ địch để chuẩn bị đáp trả hữu hạn / duy trì Attack cơ bản qua gây sát thương vật lý |
| Ashbound Brooch / Thorned Armor | Phản kích fire khi đang chịu trạng thái xấu, tính theo một trong hai chỉ số tấn công / phản kích vật lý không cần trạng thái xấu |

### Vì sao người chơi muốn trang bị các cơ chế đã sửa

| Artifact | Đội hình hoặc tình huống phù hợp | Đóng góp đáng tin cậy | Giá phải trả hoặc giới hạn có chủ đích |
|---|---|---|---|
| Bloodthirsty Blade | Người đánh vật lý bị thương, có hỗ trợ Bleeding sẵn | Mỗi lần kích hoạt hồi trọn 10% H, không roll proc bổ sung | Hy sinh một tick tương lai của mọi stack Bleeding; không phải tăng DPS miễn phí |
| Phantom Step | Nhân vật tấn công hoặc hỗ trợ mỏng, dễ chịu hit đơn mục tiêu | Khi sẵn sàng, bảo đảm một hit vốn trúng và có thể né sẽ hụt | Không né AoE/DoT hoặc các hit còn lại của hành động nhiều hit; cần đòn đánh sau để trả đòn |
| Famine Cup | Pháp sư tốn MP, có đủ duy trì từ skill, trang bị hoặc nghỉ | Skill dùng khi MP thấp và hiệu ứng sẵn sàng được giảm chi phí thực, có xem trước | Người mang không nhận MP có nguồn vật phẩm tiêu hao, kể cả qua đồng đội hoặc item định kỳ |
| Second-Hand Dial | Người hành động chậm, tank kiêm tấn công hoặc bất kỳ ai cần sát thương chung | +15% sát thương trực tiếp nền luôn có, không điều kiện hoặc CD | Sát thương bổ sung có điều kiện cần mục tiêu nhanh hơn hoặc vừa gây hại cho mình, dùng chung CD 3 |
| Resonant Tuning Fork | Đội có một người dùng phép diện rộng, có hoặc không có pháp sư thứ hai | Hit diện rộng hợp lệ đặt dấu nối đòn chắc chắn; người mang có thể dùng dấu sau đó | Hành động tạo dấu không tiêu dấu của chính nó; chỉ hành động phép thường sau đó mới dùng được |
| Choirmaster's Baton | Đồng hành Summoner, buff totem liên kết hoặc clone Ninja | Sát thương/hồi trực tiếp tăng25% cộng5 điểm mỗi summon thêm; cường độ buff totem hưởng nửa tỷ lệ | CD3, kéo dài1 lượt người mang; loại DoT/HoT; giữ xác suất; Ninja không dùng MAG |
| Grave Salt Vial | Bất kỳ người tấn công trực tiếp nào gặp địch có buff thường | Hit hợp lệ xóa buff có trong danh sách và không được bảo vệ, không cần Poison hoặc roll ngẫu nhiên | Không xóa cơ chế Elite/Boss được bảo vệ hoặc buff ngoài danh sách |
| Warrior's Necklace | Chiến binh tuyến đầu có khả năng thực sự mất HP | Buff đáp trả hữu hạn không cần healer, luân phiên loại skill hoặc skill riêng của class | Cần sống sót qua hit địch và dùng buff trước khi hết hạn |
| Ashbound Brooch | Tank vật lý hoặc phép gặp nhiều debuff | Hệ số P giúp phản kích fire hoạt động với một trong hai chỉ số tấn công cơ bản | Cần trạng thái xấu và thực sự mất HP do địch; số lần trong phòng hữu hạn |

Món có điều kiện không cần hợp mọi đội hình. 'Đáng tin cậy' nghĩa là lợi ích rõ ràng, không roll thêm
khi đã thỏa tương thích và điều kiện sự kiện đã công bố; không hứa bỏ qua tỷ lệ trúng,
miễn nhiễm, hồi dư, thành phần địch hoặc khả năng hành động. Hiển thị tương thích trước khi trang bị.

Không món nào được ngầm cần món khác chỉ để cơ chế đặc trưng đã mô tả của chính nó
có thể xảy ra. Cơ chế tự nhiên của class có thể đáp ứng yêu cầu chuyên môn hóa rõ ràng. Ví dụ,
Spiked Cloak vẫn dành cho tank vật lý: trần phản sát thương theo A, nên
UI so sánh phải hiển thị mức trả đòn thực tế và không quảng bá là bảo vệ chung cho pháp sư.
Không đổi mọi món chuyên chỉ số sang P rồi xóa mất vai trò riêng.

Không để người mang đầy HP hy sinh Bleeding cho hồi phục lãng phí, bắt đầu CD có điều kiện
khi chỉ gây sát thương nền, đặt dấu rồi bị chính hành động tạo dấu tiêu ngay, hoặc cho
pháp sư thuần một lời nguyền chỉ phạt hồi HP. Cả bốn đều là lỗi không đạt nghiệm thu,
không phải độ phức tạp ẩn hoặc độ khó thêm có thể chấp nhận.

### Yêu cầu về phạm vi sử dụng

Trang bị được không đồng nghĩa dùng được cơ chế đặc trưng. Đánh giá riêng quyền tiếp cận của người mang, nguồn mở điều kiện trong đội, thời điểm mở khóa, khả năng lặp lại và mức tận dụng chỉ số. Class chỉ có một ultimate, triệu hồi đầu ra bằng không hoặc chỉ dùng nửa bộ chỉ số không chứng minh có build thực tế thứ hai. Nhãn tương thích chỉ công bố hạn chế, không sửa được nó.

Phòng thủ Common trong phần thưởng chung phải hoạt động mà không cần class được chỉ định hoặc Artifact khác. Món chuyên dụng có thể cần vai trò hồi HP, phép hoặc vai trò rõ ràng khác, nhưng phải liệt kê đường class/skill thực sự phù hợp. Quy tắc chỉ có một class tự nhiên dùng được cần mở rộng hoặc giới hạn nguồn phần thưởng rõ ràng trước triển khai; không âm thầm đổi bảng rơi hiện tại. Phân biệt món mọi class mang được nhưng cần một class cụ thể trong đội với món mọi class tự dùng được.

Báo cáo liên kết đã rà phạm vi đủ 101 ID. Worn Wooden Shield tự hoạt động bằng cách chặn một hit. Warden's Key, Pallbearer's Chain, Dead King's Standard, Binding Spool, Mirrored Buckle, Torn Ritual Page, Worn Chalk Stub và Threshold Salt Pouch giữ cơ chế chuyên build đã duyệt trong [spec tổng hợp](artifact-1.3.0.vi.md). Báo cáo cũng ghi riêng việc Sealed Retort chỉ tận dụng một phần chỉ số và các build Bleeding cần Ninja hoặc nguồn Bleeding khác.

## Chất lượng điều kiện và quy tắc tài nguyên

Điều kiện phải thưởng cho kết quả hoặc trạng thái chiến đấu có ý nghĩa mà người chơi vốn có lý do
hướng tới. Không bắt luân phiên đánh thường/hỗ trợ/gây sát thương chỉ để mở phần thưởng không liên quan.
Gán debuff thực, hồi HP đang thiếu, xóa debuff thực, nhận đòn thay,
kết liễu và bảo vệ triệu hồi bị thương đều là kết quả hợp lệ. Dùng skill hỗ trợ
khi tài nguyên đã đầy, gán lại buff không thay đổi hoặc chỉ bỏ ra một lượt thì không.

Danh mục class hiện có 72 skill class với 216 cấp skill, tất cả có chi phí MP dương.
Ví dụ cấp I: Interpose 6 MP, Heal 6 MP, Rally 9 MP. 'Không gây sát thương' không có nghĩa
'miễn phí'; đánh thường được định nghĩa riêng là phương án miễn phí khi cần. Tuy nhiên, dùng skill hỗ trợ
không tự nó chứng minh người chơi đã xứng đáng nhận giảm mana hoặc tăng tấn công ở lượt sau.

Chỉ giữ điều kiện đánh thường với trang bị chủ đích dành cho đánh thường: Sharp Claw tạo hệ quả trực tiếp
khi trúng; Ring of Focus biến phương án miễn phí thành hồi MP hữu hạn theo phòng;
Chipped Cleaver thưởng kết liễu bằng đánh thường; Shackle of Hunger đánh đổi rõ sức mạnh skill tốn MP
để tăng sát thương đánh thường. Không món nào bắt đánh thường rồi làm hành động khác mới nhận lợi ích.
Bốn hướng chuyên môn hóa này không được thành điều kiện tiên quyết cho trang bị tấn công, pháp sư hoặc tank thông thường.

Hoàn tài nguyên là một phần MP thực sự đã trả cho skill thường kích hoạt, sau các điều chỉnh
chi phí. Tổng mọi hồi MP của người mang dựa trên chi tiêu cho cùng hành động tối đa 80% MP thực trả,
kể cả hiệu ứng ghi 'hồi' thay vì 'hoàn';
nếu vượt trần đó, giảm các phần đóng góp theo tỷ lệ và làm tròn phần phân bổ cuối xuống.
Chuyển MP cho đội từ Artifact cũng lấy từ cùng ngân sách 80% chi phí thực trả của hành động đó.
Không coi chi phí một phép là ngân sách hoàn đầy đủ mới cho từng món trang bị hoặc người nhận.
Không điều kiện chi MP nào được tạo MP ròng cho đội từ chính hành động của nó. Ring of Focus và Hollow Reed
là nguồn hồi phục riêng, có yêu cầu trạng thái chiến đấu và kiểu giới hạn riêng.
Không hiệu ứng item nào thừa hưởng chi phí MP đã trả từ nội tại, đòn triệu hồi, proc Artifact hoặc hành động cũ.

Hiệu ứng hỗ trợ phải thực sự đổi trạng thái người nhận: hồi HP hiệu quả, xóa thành công
trọn trạng thái, giảm Fear thực hoặc gán/làm mới trạng thái hữu ích. Làm mới thời hạn
chỉ hợp lệ khi thời hạn còn lại tăng lên; trạng thái đã đạt trần thời hạn/stack
không thể dùng để farm phần thưởng. Kháng tiêu số lần thử gán trạng thái,
nhưng không đủ điều kiện cho bộ lắng nghe gán thành công. Điều chỉnh chi phí/CD lúc gán là một phần
hành động thường; áp dụng trước khi kiểm tra hoàn tài nguyên và kích hoạt hồi chiêu sau thực thi.

Mọi lần review điều kiện phải trả lời: vì sao người chơi vẫn muốn làm hành động kích hoạt nếu không có
món này, lợi ích hỗ trợ hành động đó ra sao, và có thể farm bằng hành động vô dụng
hoặc miễn phí không? Nếu câu trả lời duy nhất là 'để kích hoạt Artifact', thiết kế lại điều kiện hoặc xếp
vào một trong các hướng chuyên đánh thường được chỉ rõ phía trên.

## Danh mục

**Kiểu kích hoạt** của mỗi mục khai báo giới hạn kích hoạt và cổng theo vòng đấu nếu có, hoặc ghi rõ nội tại liên tục không có bộ đếm. Chỉ số
được liệt kê, nếu có, là thường trực; Chỉ số ghi Không có nghĩa là không có bộ cộng tĩnh;
mọi cơ chế lợi ích kích hoạt chịu giới hạn phòng hoặc CD theo lượt người mang đã ghi. Bất lợi
liên tục vẫn có hiệu lực khi trang bị, kể cả Artifact không có cờ Cursed. Giữ tên, ID và cốt truyện hiện có; độ hiếm theo bảng tier sửa đổi rõ ràng.

### Common — 18 món

#### Iron Gauntlet

- **ID:** `iron-gauntlet` · Làm lại · **Hướng build:** Tạo đà vật lý
- **Chỉ số:** ATK S(8,20).
- **Kiểu kích hoạt:** Giới hạn theo phòng — 3 lần/phòng.
- **Cơ chế:** Sau khi hành động trực tiếp vật lý làm mất HP địch, nhận +20% Attack cơ bản đến hết lượt theo lịch tiếp theo của người mang.
- **Xử lý:** Một lần/hành động; buff áp dụng sau hành động đó, không cộng dồn và không làm mới khi còn giữ.

#### Worn Wooden Shield

- **ID:** `worn-wooden-shield` · Làm lại · **Hướng build:** Chặn một hit
- **Chỉ số:** Không có; chỉ cơ chế.
- **Kiểu kích hoạt:** Hồi chiêu — 2 lượt người mang.
- **Cơ chế:** Khi một hit trực tiếp đơn mục tiêu từ địch vốn sẽ trúng và gây sát thương dương lên người mang, chặn tối đa lượng sát thương bằng 6% H, nhưng không quá 40% sát thương đầu vào của hit đó.
- **Xử lý:** Mọi class đều dùng được trước hit trực tiếp vật lý hoặc phép; không cần skill nhận thay, bảo vệ đồng đội, Artifact khác hoặc đang thiếu HP. Dùng kết quả hit đã roll, sau giảm sát thương không từ Artifact và trước hấp thụ lá chắn. Gọi D là sát thương tại bước đó; lượng chặn yêu cầu là min(round(0.06 * H), floor(0.40 * D)). Kết hợp với các giảm sát thương Artifact khác trong trần chung 40%: chỉ dùng phần hạn mức giảm còn lại, và Artifact không được làm sát thương cuối thấp hơn D - floor(0.40 * D). Với D=100 và Artifact khác đã chặn25, món này chỉ chặn thêm tối đa15, không phải thêm40. Chỉ bắt đầu CD 2 khi thực sự chặn thêm lượng sát thương đầu vào dương; giữ lại HP lá chắn đang có cũng là lợi ích. Đánh hụt, né, miễn nhiễm, lượng chặn làm tròn bằng không hoặc trần giảm sát thương đã hết không tiêu CD. Tối đa một lần chặn thành công mỗi hành động địch; các hit sau không đổi. Không áp dụng AoE, DoT, chi phí tự trả hoặc hủy trạng thái đi kèm. Không tạo HP lá chắn, buff Defense tạm thời hoặc hành động mới. Ví dụ không có giảm sát thương Artifact khác: H=500 chặn30 từ hit100 sát thương,20 từ hit50, hoặc30 từ hit300.

#### Charm of Life

- **ID:** `charm-of-life` · Làm lại · **Hướng build:** Sinh tồn

- **Cơ chế:** Trước sát thương trực tiếp, xét HP hiện tại; khi đủ điều kiện cấp khiên trong 3 lượt. +1 tăng HP và lượng khiên.
- **Thông số bậc 0 (mô tả trong game):** +35 max HP or +22% of base max HP, whichever is greater in magnitude. If unshielded when an enemy attack targets you, gain 15% of your base max HP as a shield before damage. the shield lasts 3 turns (when HP is 40% or lower) (1 per room).
- **Thông số +1 (mô tả trong game):** +45 max HP or +27.5% of base max HP, whichever is greater in magnitude. If unshielded when an enemy attack targets you, gain 19% of your base max HP as a shield before damage. the shield lasts 3 turns (when HP is 40% or lower) (1 per room).

#### Small Mana Gem

- **ID:** `small-mana-gem` · Làm lại · **Hướng build:** Hiệu quả MP

- **Cơ chế:** Hoàn 25% MP thực trả, +1 hoàn 30%.
- **Thông số bậc 0 (mô tả trong game):** +18 max MP or +22% of base max MP, whichever is greater in magnitude. After using a skill that spends MP, recover 25% of its actual MP cost (2-turn cooldown).
- **Thông số +1 (mô tả trong game):** +22 max MP or +27.5% of base max MP, whichever is greater in magnitude. After using a skill that spends MP, recover 30% of its actual MP cost (2-turn cooldown).

#### Sharp Claw

- **ID:** `sharp-claw` · Làm lại · **Hướng build:** Bleeding qua đánh thường

- **Cơ chế:** Gây Bleeding 2 nhịp theo xác suất giảm theo số cộng dồn; sát thương lên mục tiêu đã Bleeding tăng 10%, +1 tăng 12,5%. CD3 chỉ bắt đầu khi dùng thưởng sát thương.
- **Thông số bậc 0 (mô tả trong game):** After a basic attack costs an enemy HP, apply Bleeding to the first survivor for 2 ticks. chance by existing stacks (0 upward): 100 / 90 / 80 / 70 / 60% (no cooldown). Deal 10% more direct damage to an enemy with Bleeding (3-turn cooldown).
- **Thông số +1 (mô tả trong game):** After a basic attack costs an enemy HP, apply Bleeding to the first survivor for 2 ticks. chance by existing stacks (0 upward): 100 / 90 / 80 / 70 / 60% (no cooldown). Deal 12.5% more direct damage to an enemy with Bleeding (3-turn cooldown).

#### Stone of Endurance

- **ID:** `stone-of-endurance` · Làm lại · **Hướng build:** Sinh tồn

- **Cơ chế:** Không kích hoạt trong lượt đầu của người mang; giữ điều kiện HP và hồi máu cũ.
- **Thông số bậc 0 (mô tả trong game):** +25 max HP or +14% of base max HP, whichever is greater in magnitude. At the end of your turn, heal 8% of your base max HP if you have 60% HP or less (when HP is 60% or lower, available from owner turn 2) (4-turn cooldown).
- **Thông số +1 (mô tả trong game):** +31 max HP or +17.5% of base max HP, whichever is greater in magnitude. At the end of your turn, heal 10% of your base max HP if you have 60% HP or less (when HP is 60% or lower, available from owner turn 2) (4-turn cooldown).

#### Ring of Focus

- **ID:** `ring-of-focus` · Làm lại · **Hướng build:** Luân chuyển mana

- **Cơ chế:** CD2; hồi 5% MP cơ bản, +1 hồi 6,5%.
- **Thông số bậc 0 (mô tả trong game):** +12 max MP or +15% of base max MP, whichever is greater in magnitude. After a basic attack removes enemy HP, recover 5% of your base max MP (2-turn cooldown).
- **Thông số +1 (mô tả trong game):** +15 max MP or +18.75% of base max MP, whichever is greater in magnitude. After a basic attack removes enemy HP, recover 6.5% of your base max MP (2-turn cooldown).

#### Warrior's Necklace

- **ID:** `warriors-necklace` · Làm lại · **Hướng build:** Chiến binh bị thương đáp trả

- **Cơ chế:** Sau khi trúng đòn mới cường hóa đòn đánh thường kế tiếp trong tối đa 2 lượt; khóa lượt đầu và CD4. Sát thương thêm là 10 + 25% ATK cơ bản, +1 là 12 + 30%.
- **Thông số bậc 0 (mô tả trong game):** +5 defense or +12% of base defense, whichever is greater in magnitude. After an enemy hit costs HP, your next basic attack deals 10 plus 25% of base Attack extra damage; expires after 2 turns (available from owner turn 2) (4-turn cooldown).
- **Thông số +1 (mô tả trong game):** +6 defense or +15% of base defense, whichever is greater in magnitude. After an enemy hit costs HP, your next basic attack deals 12 plus 30% of base Attack extra damage; expires after 2 turns (available from owner turn 2) (4-turn cooldown).

#### Pendant of Calm

- **ID:** `pendant-of-calm` · Làm lại · **Hướng build:** Fear

- **Cơ chế:** Giảm Fear cuối vòng, tối đa hai lần trong hai vòng đầu.
- **Thông số bậc 0 (mô tả trong game):** +18 max HP or +10% of base max HP, whichever is greater in magnitude. At round end, lose 5 Fear if your Fear is above 70 (when Fear is above 70, only through round 2) (2 per room).
- **Thông số +1 (mô tả trong game):** +22 max HP or +12.5% of base max HP, whichever is greater in magnitude. At round end, lose 6 Fear if your Fear is above 70 (when Fear is above 70, only through round 2) (2 per room).

#### Traveler's Ration

- **ID:** `travelers-ration` · Làm lại · **Hướng build:** Thích ứng Satiety
- **Chỉ số:** Không có; chỉ cơ chế.
- **Kiểu kích hoạt:** Giới hạn theo phòng — 1 lần/phòng; hiệu ứng dùng chung toàn đội, không cộng dồn.
- **Cơ chế:** Lần đầu hoàn tất phòng, chụp Satiety của đội trước lượng hao Satiety thông thường của lần hoàn tất đó. Nếu Satiety ít nhất 50, hồi 10% H cho người mang còn sống đang làm đại diện. Nếu Satiety dưới 50, thay vào đó giảm 20% lượng hao Satiety khi hoàn tất phòng đó.
- **Xử lý:** Áp dụng khi hoàn tất cả phòng chiến đấu và không chiến đấu, không chỉ khi thắng trận. Hai nhánh loại trừ nhau: đúng 50 chọn hồi HP; 49 chọn giảm hao. Nhiều bản sao trang bị ở bất kỳ đâu trong đội chỉ cho một hiệu ứng gộp, không thêm lần hồi hoặc giảm hao; chọn người mang còn sống đầu tiên theo thứ tự đội làm đại diện. Hệ số hao là 0.8, áp dụng một lần (10 thành 8, 5 thành 4), không đổi chi phí event hoặc tăng Satiety không liên quan. Dù nhánh hồi HP gặp người đầy HP, không thể phát lại hoàn tất phòng về sau; không đổi nhánh sau hao hoặc sau thay đổi Satiety tiếp theo. Vào lại, vòng mới, trận phụ và tải lại không chuẩn bị lại hiệu ứng. Món này không cộng chỉ số thường trực.

#### Cracked Scrying Glass

- **ID:** `cracked-scrying-glass` · Làm lại · **Hướng build:** Phép
- **Chỉ số:** MAG S(8,20).
- **Kiểu kích hoạt:** Giới hạn theo phòng — 2 lần/phòng.
- **Cơ chế:** Skill gây sát thương phép tốn MP dùng lên địch đầy HP được +35% sát thương trực tiếp lên địch đó cho hành động này.
- **Xử lý:** Mọi địch đầy HP bị hành động trúng đều nhận thêm sát thương, kể cả từng mục tiêu của đòn diện rộng; đánh hụt không tiêu lần dùng.

#### Chipped Cleaver

- **ID:** `chipped-cleaver` · Mới · **Hướng build:** Đánh thường
- **Chỉ số:** ATK S(6,14).
- **Kiểu kích hoạt:** Giới hạn theo phòng — 2 lần/phòng.
- **Cơ chế:** Sau khi người mang trực tiếp giết địch bằng đánh thường, đánh một địch khác với sát thương vật lý 55% A.
- **Xử lý:** Mục tiêu phụ được chọn xác định; không có mục tiêu thì không kích hoạt. Mạng hạ bởi đòn phụ không kích hoạt bất kỳ cơ chế khi hạ địch nào.

#### Padded Bracer

- **ID:** `padded-bracer` · Mới · **Hướng build:** Phòng thủ mở đầu
- **Chỉ số:** DEF D(5,12).
- **Kiểu kích hoạt:** Giới hạn theo phòng — 2 lần/phòng.
- **Cơ chế:** Khi hit trực tiếp từ địch sắp làm mất lượng HP ít nhất bằng 15% H sau giảm sát thương thông thường và trước lá chắn, giảm 30% sát thương hit đó.
- **Xử lý:** Đánh giá hit đã roll trước khi chốt sát thương; một lần/hành động địch; hit sau không được giảm từ lần kích hoạt này.

#### Soot-Stained Lens

- **ID:** `soot-stained-lens` · Mới · **Hướng build:** Mở đòn phép
- **Chỉ số:** MAG S(6,14).
- **Kiểu kích hoạt:** Hồi chiêu — 2 lượt người mang.
- **Cơ chế:** Trước skill gây sát thương phép tốn MP, nếu người mang không có trạng thái có hại, cho hành động đó +25% sát thương trực tiếp.
- **Xử lý:** Kiểm tra điều kiện khi chốt thực thi; một lần/hành động.

#### Stitched Purse

- **ID:** `stitched-purse` · Mới · **Hướng build:** Kinh tế
- **Chỉ số:** HP S(20,12).
- **Kiểu kích hoạt:** Giới hạn theo phòng — 1 lần/phòng.
- **Cơ chế:** Sau khi thắng trận, nhận thêm 20% coin từ tiêu diệt địch trong chiến đấu của phòng này.
- **Xử lý:** 1 lần khi thực sự thắng trận trong phòng. Coin thêm bằng max(1, floor(0.20 * phần thưởng coin chiến đấu thông thường dương của phòng này)); không có thưởng cơ bản dương thì không thêm coin hoặc tiêu lần dùng. Hiệu ứng toàn đội cùng ID gộp lại và loại trừ event, bán đồ, xử lý phòng lặp lại và trận phụ trong cùng phòng. Một quái yếu hiện tại có thể rơi4 coin; thưởng của nó là1, không phải số không không thể cảm nhận. Phòng thưởng cao hơn vẫn dùng phần trăm đã ghi, không biến thành mức tối thiểu cố định trên mỗi quái.

#### Copper Prayer Bead

- **ID:** `copper-prayer-bead` · Mới · **Hướng build:** Giữ bình tĩnh
- **Chỉ số:** Không có; chỉ cơ chế.
- **Kiểu kích hoạt:** Hồi chiêu — 3 lượt người mang.
- **Cơ chế:** Đầu lượt theo lịch của người mang, nếu Faith ít nhất 60, giảm Fear của họ đi 12.
- **Xử lý:** Phải thực sự giảm Fear; không tạo Faith.

#### Split Hourglass

- **ID:** `split-hourglass` · Mới · **Lối xây dựng:** Mở đầu chậm

- **Cơ chế:** Thêm ATK −10%, +1 −12%, cùng Speed −2; CD4 thay giới hạn phòng.
- **Thông số bậc 0 (mô tả trong game):** +4 attack or +10% of base attack, whichever is greater in magnitude. When a direct hit damages an enemy that already began its turn, apply Caught by Sand. Lowers Speed until the next round ends. Also lower Attack by 10% with Enfeebled for 2 turns (4-turn cooldown).
- **Thông số +1 (mô tả trong game):** +5 attack or +12.5% of base attack, whichever is greater in magnitude. When a direct hit damages an enemy that already began its turn, apply Caught by Sand. Lowers Speed until the next round ends. Also lower Attack by 12% with Enfeebled for 2 turns (4-turn cooldown).

#### Linen Wrist Wrap

- **ID:** `linen-wrist-wrap` · Mới · **Lối xây dựng:** Duy trì sức bền cho người hồi HP
- **Chỉ số:** HP S(20,12).
- **Kiểu kích hoạt:** Giới hạn theo phòng — 3 lần kích hoạt/phòng.
- **Cơ chế:** Sau khi người mang dùng skill hồi HP cho một thành viên khác trong đội, hồi HP cho người mang bằng 25% lượng hồi phục thực tế đó, tối đa 5% H.
- **Xử lý:** Một lần hồi/hành động; chỉ tính hồi HP từ skill thông thường.

### Rare — 36 món

#### Knotted Red Thread

- **ID:** `knotted-red-thread` · Làm lại · **Lối xây dựng:** Phòng vệ trạng thái

- **Cơ chế:** CD3; chặn mọi debuff từ một hành động sát thương, không chặn HP damage.
- **Thông số bậc 0 (mô tả trong game):** Cancel all harmful statuses applied to you by one enemy damage action; HP damage still applies (3-turn cooldown).
- **Thông số +1 (mô tả trong game):** Không thể nâng tại Forge.

#### Iron Heel

- **ID:** `iron-heel` · Mới · **Lối xây dựng:** Tank chậm
- **Chỉ số:** DEF D(6,14); SPD -1.
- **Kiểu kích hoạt:** Hồi chiêu — 2 lượt của người mang.
- **Cơ chế:** Khi một hành động trực tiếp từ phía địch nhắm vào người mang và kẻ tấn công có Speed hiện tại cao hơn người mang, giảm 25% sát thương trực tiếp của hành động đó.
- **Xử lý:** So sánh Speed thực tế tại lúc bắt đầu hành động; một lần kích hoạt/hành động; hình phạt Speed thường trực vẫn tồn tại.

#### Ancient Sword

- **ID:** `ancient-sword` · Làm lại · **Lối xây dựng:** Mở đầu

- **Cơ chế:** CD3; thưởng sát thương 20%, +1 là 25%.
- **Thông số bậc 0 (mô tả trong game):** +12 attack or +24% of base attack, whichever is greater in magnitude. Deal 20% more direct damage to one enemy above 75% HP (3-turn cooldown).
- **Thông số +1 (mô tả trong game):** +15 attack or +30% of base attack, whichever is greater in magnitude. Deal 25% more direct damage to one enemy above 75% HP (3-turn cooldown).

#### Heart of Stone

- **ID:** `heart-of-stone` · Làm lại · **Lối xây dựng:** Tank

- **Cơ chế:** Khiên kéo dài 3 lượt; hồi 2% HP cơ bản mỗi lượt còn khiên, +1 hồi 2,5%.
- **Thông số bậc 0 (mô tả trong game):** +10 defense or +22.5% of base defense, whichever is greater in magnitude. If unshielded when an enemy attack targets you, gain 12% of your base max HP as a shield before damage. the shield lasts 3 turns (3-turn cooldown). At turn start, heal 2% of base max HP while shielded (1-turn cooldown).
- **Thông số +1 (mô tả trong game):** +13 defense or +27.5% of base defense, whichever is greater in magnitude. If unshielded when an enemy attack targets you, gain 15% of your base max HP as a shield before damage. the shield lasts 3 turns (3-turn cooldown). At turn start, heal 2.5% of base max HP while shielded (1-turn cooldown).

#### Eternal Vial

- **ID:** `eternal-vial` · Làm lại · **Lối xây dựng:** Cứu nguy
- **Chỉ số:** HP S(55,24).
- **Kiểu kích hoạt:** Hồi chiêu — 4 lượt của người mang.
- **Cơ chế:** Sau khi sát thương từ phía địch khiến người mang còn sống ở mức tối đa 35% HP tối đa, hồi 15% H.
- **Xử lý:** Không hồi khi bắt đầu phòng và không hồi sinh; mỗi lần kích hoạt tiếp theo cần một sự kiện từ phía địch mới đủ điều kiện.

#### Arcane Core

- **ID:** `arcane-core` · Làm lại · **Lối xây dựng:** Bùng nổ mana

- **Cơ chế:** Đòn đánh hoặc skill của chính người mang hạ địch hồi 10% MP cơ bản, +1 là 13%; CD3, nhiều mạng cùng hành động chỉ tính một lần.
- **Thông số bậc 0 (mô tả trong game):** +25 max MP or +24% of base max MP, whichever is greater in magnitude. When your attack or skill personally kills an enemy, recover 10% of your base max MP (3-turn cooldown).
- **Thông số +1 (mô tả trong game):** +33 max MP or +30% of base max MP, whichever is greater in magnitude. When your attack or skill personally kills an enemy, recover 13% of your base max MP (3-turn cooldown).

#### Thorned Armor

- **ID:** `thorned-armor` · Làm lại · **Lối xây dựng:** Phản kích
- **Chỉ số:** DEF D(8,16).
- **Kiểu kích hoạt:** Giới hạn theo phòng — 3 lần kích hoạt/phòng.
- **Cơ chế:** Sau khi một hành động trực tiếp từ phía địch làm người mang mất HP và người mang sống sót, đánh kẻ tấn công còn sống bằng sát thương vật lý 45% A.
- **Xử lý:** Một đòn phản kích cho mỗi hành động từ phía địch; sát thương kết thúc chuỗi kích hoạt; kẻ tấn công phải vẫn là mục tiêu có thể tiếp cận.

#### Venomous Dagger (Relic)

- **ID:** `venomous-dagger-relic` · Làm lại · **Lối xây dựng:** Thiết lập Poison

- **Cơ chế:** Magic Poison I trong 2 nhịp, +1 là cấp II trong 3 nhịp; bỏ qua miễn nhiễm và kháng Poison nhưng vẫn qua DEF.
- **Thông số bậc 0 (mô tả trong game):** After a direct attack costs an enemy HP, apply Magic Poison to the first survivor for 2 ticks (2-turn cooldown).
- **Thông số +1 (mô tả trong game):** After a direct attack costs an enemy HP, apply Magic Poison II to the first survivor for 3 ticks (2-turn cooldown).

#### Vampiric Fang

- **ID:** `vampiric-fang` · Làm lại · **Lối xây dựng:** HP thấp
- **Chỉ số:** Không có; chỉ cơ chế.
- **Kiểu kích hoạt:** Giới hạn theo phòng — 3 lần kích hoạt/phòng.
- **Cơ chế:** Sau khi một hành động trực tiếp làm kẻ địch mất HP, hồi HP cho người mang bằng 18% tổng HP thực tế đã lấy đi, tối đa 10% H.
- **Xử lý:** Không hồi từ sát thương vượt HP còn lại, item, DoT, summon hoặc hiệu ứng kích hoạt; một lần hồi/hành động.

#### Featherweight Boots

- **ID:** `featherweight-boots` · Làm lại · **Lối xây dựng:** Lợi thế Speed và đánh đổi khi đánh mục tiêu nhanh hơn
- **Chỉ số:** SPD +2.
- **Kiểu kích hoạt:** Giới hạn theo phòng — 2 lần kích hoạt có lợi/phòng; hình phạt khi người mang chậm hơn là thường trực và không tiêu lần kích hoạt.
- **Cơ chế:** So sánh SPD hiện tại của người mang với SPD hiện tại của mục tiêu địch. Nếu SPD người mang cao hơn, tăng sát thương trực tiếp lên mục tiêu đó theo `20% + (wearerSPD - targetSPD) * 1%`. Nếu SPD người mang thấp hơn, giảm 25% sát thương trực tiếp lên mục tiêu đó. Bằng SPD thì không có thưởng hoặc phạt.
- **Xử lý:** Dùng SPD thực tế hiện tại, gồm trang bị và các điều chỉnh Speed đang có, không gồm ưu tiên skill chỉ dùng để xếp thứ tự lượt; chốt riêng từng mục tiêu khi hành động đánh giá mục tiêu đó lần đầu. Một mục tiêu được hưởng lợi/hành động; phần thưởng áp dụng cho mục tiêu đó trong toàn bộ hành động và chỉ tiêu một lượt dùng theo phòng khi thực sự gây mất HP. Khi đã dùng hết cả hai lần có lợi, mục tiêu chậm hơn người mang không nhận thêm sát thương, nhưng hình phạt khi người mang chậm hơn vẫn áp dụng với mọi kẻ địch nhanh hơn người mang. Hình phạt tính riêng từng mục tiêu bất kể số lượt dùng có lợi và không hoàn lại hoặc tiêu lượt dùng. Bằng SPD không tiêu lượt dùng. Không tính lại thứ tự lượt đã chốt. Vẫn áp dụng giới hạn tổng thưởng sát thương dương từ Artifact thông thường. Ví dụ: SPD người mang 15 so với mục tiêu 10 cho +25% sát thương; SPD người mang 10 so với mục tiêu 15 cho -25%; 10 so với 10 không thay đổi.

#### Quickcharge Rune

- **ID:** `quickcharge-rune` · Làm lại · **Lối xây dựng:** Nhịp độ debuff

- **Cơ chế:** Đặt lại hồi chiêu skill về sẵn sàng, CD4; khóa hai lượt đầu, +1 khóa lượt đầu.
- **Thông số bậc 0 (mô tả trong game):** When a paid skill applies a harmful status, reset that skill’s cooldown so it is ready (available from owner turn 3) (4-turn cooldown).
- **Thông số +1 (mô tả trong game):** When a paid skill applies a harmful status, reset that skill’s cooldown so it is ready (available from owner turn 2) (4-turn cooldown).

#### Blackened Locket

- **ID:** `blackened-locket` · Làm lại · Nguyền rủa · **Lối xây dựng:** Nguyền rủa HP thấp
- **Chỉ số:** HP -S(30,15); ATK S(14,28).
- **Kiểu kích hoạt:** Giới hạn theo phòng — 3 lần kích hoạt/phòng.
- **Cơ chế:** Hành động gây sát thương trực tiếp bắt đầu khi người mang có tối đa 40% HP được +40% sát thương.
- **Xử lý:** Hình phạt HP tối đa của lời nguyền luôn tồn tại; một lần kích hoạt áp dụng cho toàn bộ hành động; bắt đầu khi thực thi hành động.

#### Shackle of Hunger

- **ID:** `shackle-of-hunger` · Làm lại · Nguyền rủa · **Lối xây dựng:** Đánh thường nguyền rủa

- **Cơ chế:** Unique; bỏ phạt DEF tĩnh. Hao Satiety tăng 20%, dưới 50 tăng 50%; dưới 50 nhận ATK/MAG +30%, DEF −30%.
- **Thông số bậc 0 (mô tả trong game):** +12 attack or +24% of base attack, whichever is greater in magnitude. Basic attacks deal 50% more direct damage. Paid skills always deal 15% less direct damage (2-turn cooldown). Below 50 Satiety, gain 30% Attack and Magic Power and lose 30% Defense (no cooldown). Satiety drains 20% more; below 50, it drains 50% more instead.
- **Thông số +1 (mô tả trong game):** Không thể nâng tại Forge.

#### Unstable Core

- **ID:** `unstable-core` · Làm lại · Nguyền rủa · **Lối xây dựng:** Pháp sư nguyền rủa

- **Cơ chế:** Skill tốn thêm 25% MP. Xác suất 1% cho tổng thưởng sát thương 80%, phá hủy bản sao và trừ HP bằng MP cộng thêm của món, không gây chết.
- **Thông số bậc 0 (mô tả trong game):** +30 max MP or +30% of base max MP, whichever is greater in magnitude. Paid damaging skills deal 40% more direct damage (3-turn cooldown). A skill has a 1% chance to gain 80% total damage, then permanently destroy this copy and lose HP equal to the max MP it granted, without reducing HP below 1 (no cooldown). Your skills cost 25% more MP.
- **Thông số +1 (mô tả trong game):** Không thể nâng tại Forge.

#### Heavy Guilt

- **ID:** `heavy-guilt` · Làm lại · Nguyền rủa · **Lối xây dựng:** Gánh Fear cho đồng đội bằng lời nguyền

- **Cơ chế:** Trong ba vòng đầu, nhận Fear thay cả đội suốt vòng khi kích hoạt; tối đa một lần mỗi vòng và dừng nhận khi Fear vượt 80.
- **Thông số bậc 0 (mô tả trong game):** -8 defense or -15% of base defense, whichever is greater in magnitude. +30 max HP or +12% of base max HP, whichever is greater in magnitude. Take incoming Fear for the rest of the party for one round (only through round 3, while Fear is 80 or lower) (3 per room, once per round).
- **Thông số +1 (mô tả trong game):** Không thể nâng tại Forge.

#### Worn Wedding Band

- **ID:** `worn-wedding-band` · Làm lại · **Lối xây dựng:** Bảo vệ đồng đội

- **Cơ chế:** MP cộng 15 hoặc 20% cơ bản, +1 là 18 hoặc 24%; khiên tồn tại 2 lượt, CD3.
- **Thông số bậc 0 (mô tả trong game):** +15 max MP or +20% of base max MP, whichever is greater in magnitude. After enemy damage leaves another party member at 35% HP or less, shield the lowest-HP qualifying ally for 15% of their base max HP. the shield lasts 2 turns (3-turn cooldown).
- **Thông số +1 (mô tả trong game):** +18 max MP or +24% of base max MP, whichever is greater in magnitude. After enemy damage leaves another party member at 35% HP or less, shield the lowest-HP qualifying ally for 18.75% of their base max HP. the shield lasts 2 turns (3-turn cooldown).

#### Child's Whittled Horse

- **ID:** `childs-whittled-horse` · Làm lại · **Lối xây dựng:** Ổn định Fear
- **Chỉ số:** DEF D(8,15).
- **Kiểu kích hoạt:** Giới hạn theo phòng — 2 lần kích hoạt/phòng.
- **Cơ chế:** Sau khi người mang mất một hành động theo lịch vì Fear, giảm 18 Fear và cấp lá chắn cho người mang bằng 8% H.
- **Xử lý:** Hành động vẫn bị mất; không kích hoạt do choáng hoặc khi việc mất lượt do Fear đã được ngăn. Nội tại miễn nhiễm Fear hiện có của Paladin ngăn điều kiện kích hoạt này, vì vậy không đề xuất hiệu ứng đặc trưng cho Paladin chỉ vì chỉ số DEF.

#### Half a Chalice

- **ID:** `half-a-chalice` · Làm lại · **Lối xây dựng:** Lan tỏa hồi HP
- **Chỉ số:** Không có; chỉ cơ chế.
- **Kiểu kích hoạt:** Giới hạn theo phòng — 3 lần kích hoạt/phòng.
- **Cơ chế:** Sau khi skill hồi HP thông thường của người mang thực sự hồi HP cho một thành viên còn sống khác, tự động hồi HP cho một thành viên còn sống đủ điều kiện có tỷ lệ HP hiện tại thấp nhất. Với hồi đơn mục tiêu, lượng hồi thêm bằng 35% lượng hồi thường không chí mạng thực tế của đồng đội đó. Với hồi cả đội, lượng hồi thêm bằng 35% lượng hồi thường không chí mạng thực tế trung bình của tất cả thành viên còn sống được lần hồi gốc nhắm tới.
- **Xử lý:** Với hồi đơn mục tiêu, loại người mang và đồng đội được hồi ban đầu khỏi danh sách chọn phụ. Với hồi cả đội, loại người mang nhưng cho phép đồng đội đã được hành động gốc hồi tiếp tục nhận lượng hồi thêm; nếu không, hồi cả đội sẽ không còn người nhận hợp lệ. Hòa thì theo thứ tự đội. Với mỗi người nhận ban đầu, tính các hiệu ứng hồi thông thường như thể không lần hồi nào của hành động này chí mạng, áp dụng các điều chỉnh hồi không chí mạng thông thường và giới hạn theo HP thiếu; gộp nhiều hiệu ứng hồi trên mỗi thành viên mà không đếm một người hai lần. Thành viên được nhắm tới nhưng đã đầy HP đóng góp 0 vào trung bình đội và vẫn được tính trong mẫu số. Tính cả người mang trong trung bình nếu lần hồi đội gốc nhắm tới họ; loại thành viên đã chết hoặc không được nhắm tới. Tính trung bình không làm tròn trung gian, sau đó lượng hồi danh nghĩa thêm là floor(0.35 * mean). Ví dụ: lượng hồi thường thực tế cho đội là 80, 100, 120 và 100 có trung bình 100 và tạo một lần hồi thêm 35; các giá trị 0, 40, 80 và 120 có trung bình 60 và tạo 21. Hồi đơn mục tiêu thường 100 nhưng chí mạng thành 150 vẫn chỉ tạo 35; nếu đồng đội đó chỉ thiếu 60 HP thì tạo 21. Chọn người nhận thêm sau khi hành động thông thường kết thúc, và kích hoạt tối đa một lần/hành động thông thường. Hồi nhiều mục tiêu trong đội theo cách khác dùng cùng quy tắc trung bình trên những thành viên thực sự được nhắm tới. Giới hạn hồi thêm theo HP còn thiếu và tuân thủ quy tắc ngăn hồi HP; không áp dụng lại khuếch đại hồi HP hoặc quay thêm chí mạng hồi HP. Không có người bị thương hợp lệ hoặc không hồi thêm HP thực tế thì không tiêu lượt dùng theo phòng. Hồi chỉ cho bản thân, item, summon, nhịp DoT/HoT và hồi từ Artifact/hiệu ứng kích hoạt không kích hoạt quy tắc này. Lượng hồi thêm kết thúc chuỗi và không thể kích hoạt Half a Chalice khác hoặc bất kỳ hiệu ứng khi hồi HP nào khác.

#### Resonant Tuning Fork

- **ID:** `resonant-tuning-fork` · Làm lại · **Lối xây dựng:** Cộng hưởng phép diện rộng
- **Chỉ số:** Không có; chỉ cơ chế.
- **Kiểu kích hoạt:** Hồi chiêu — 2 lượt của người mang.
- **Cơ chế:** Sau khi một skill thông thường có trả MP gây sát thương phép làm mất HP của ít nhất 2 kẻ địch khác nhau, đánh dấu Resonance lên từng kẻ địch còn sống đã chịu mất HP do phép. Hành động sát thương phép trực tiếp tiếp theo sau đó của một thành viên trong đội lên mục tiêu được đánh dấu nhận +25% sát thương đối với mục tiêu ấy và tiêu dấu của nó.
- **Xử lý:** Giữ CD 2 lượt của người mang. Đánh dấu các mục tiêu là một lần kích hoạt, không phải một lần/mục tiêu. Dấu cùng ID chưa tiêu hiện có không cộng dồn hoặc làm mới; chỉ bắt đầu CD nếu đặt ít nhất một dấu mới. Dấu không thể bị tiêu bởi hành động gốc tạo ra nó, đòn sau của cùng hành động, tiếng vọng Artifact, summon, DoT hoặc đòn vật lý. Người mang có thể tiêu dấu bằng hành động phép sau của chính mình, vì vậy đội một pháp sư vẫn phù hợp. Giữ dấu cho hành động thông thường đủ điều kiện tiếp theo của đội tại đòn phép đầu tiên thực sự gây mất HP, áp dụng điều chỉnh cho mọi đòn phép của hành động đó lên mục tiêu, rồi tiêu dấu khi toàn bộ hành động kết thúc; hành động trượt/chỉ trúng lá chắn không tiêu dấu. Censer of Ash vẫn chốt các họ trạng thái trước từng đòn liên quan như bình thường, nên dấu đang giữ vẫn tồn tại trong suốt hành động đó. Dấu hết hạn vào cuối 2 lượt theo lịch tiếp theo của nguồn còn sống hoặc khi kết thúc giao tranh; xóa dấu khi nguồn chết. Việc đặt dấu được dữ liệu khai báo là chắc chắn, không quay thêm xác suất kích hoạt/kháng, nhưng vẫn chịu miễn nhiễm cụ thể với dấu và tính hợp lệ của mục tiêu. Chỉ thay đổi sát thương phép trực tiếp tiếp theo, không thay đổi Defense, xác suất trạng thái hoặc cơ chế boss. Thời điểm/người hưởng khác Hourkeeper's Eye: nối tiếp một hành động chỉ dùng phép sau skill diện rộng, thay vì cửa sổ tăng mọi sát thương trực tiếp kéo dài của người hành động chậm.

#### Bitter Root Charm

- **ID:** `bitter-root-charm` · Làm lại · **Lối xây dựng:** Duy trì sức bền bằng kháng trạng thái
- **Chỉ số:** Không có; chỉ cơ chế.
- **Kiểu kích hoạt:** Hồi chiêu — 3 lượt của người mang.
- **Cơ chế:** Đầu lượt theo lịch của người mang, xóa một trạng thái có hại cũ nhất và hồi 6% H nếu đã xóa được trạng thái.
- **Xử lý:** Cần có trạng thái có hại có thể xóa; xóa toàn bộ trạng thái; bắt đầu CD trước lượng hồi kết thúc chuỗi tiếp theo.

#### Hunter's Tally Stick

- **ID:** `hunters-tally-stick` · Làm lại · **Lối xây dựng:** Kết liễu
- **Chỉ số:** ATK S(10,18).
- **Kiểu kích hoạt:** Giới hạn theo phòng — 3 lần kích hoạt/phòng.
- **Cơ chế:** Hành động trực tiếp lên mục tiêu có tối đa 35% HP bỏ qua 30% Defense của mục tiêu đó.
- **Xử lý:** Một mục tiêu/hành động; cộng 30 điểm phần trăm vào ignoreDefensePercent của skill/đòn đã xử lý, rồi chặn tổng trong 0–100%. Áp dụng phần bỏ qua tổng lên Defense thông thường với sàn bằng không; không bao giờ tạo Defense âm. Không bỏ qua shell hoặc miễn nhiễm sát thương; không có sát thương kích hoạt riêng.

#### Grave Salt Vial

- **ID:** `grave-salt-vial` · Mới · **Lối xây dựng:** Thanh tẩy buff thông thường
- **Chỉ số:** Không có; chỉ cơ chế.
- **Kiểu kích hoạt:** Hồi chiêu — 2 lượt của người mang.
- **Cơ chế:** Sau khi hành động trực tiếp của người mang làm kẻ địch mất HP, xóa một trạng thái có lợi đủ điều kiện được liệt kê rõ trong danh sách cho phép xóa buff của Artifact này; không cần Poison.
- **Xử lý:** Giữ CD 2 lượt của người mang và danh sách chính xác guard, guard-ii, guard-iii, empower và fortify. Chọn kẻ địch chịu mất HP còn sống đầu tiên có buff được phép và không được bảo vệ; xóa buff được phép cũ nhất, hòa dấu thời gian thì theo ID trạng thái. Mỗi thể hiện áp dụng còn phải có protectedFromArtifactDispel false. Không bao giờ xóa pha boss/elite, shell/hình thái, tích lực/báo hiệu, enrage/bloodrage, đặc tính vĩnh viễn và trạng thái theo kịch bản được bảo vệ, kể cả khi một thể hiện được bảo vệ dùng lại ID nằm trong danh sách cho phép. Không tự động bao gồm rank khác hoặc buff chỉ số khác. Dữ liệu khai báo ID và bảo vệ nguồn; engine không phỏng đoán theo tên/tier. Đòn không có buff xóa được không tiêu CD. Món này thanh tẩy ngay một lớp phòng vệ thông thường đã biết khi đòn tương thích trúng; nó không áp dụng Poison và không cần đội hình Poison.

#### Executioner's Whetstone

- **ID:** `executioners-whetstone` · Mới · **Lối xây dựng:** Hồi chiêu cho skill kết liễu

- **Cơ chế:** Skill hạ địch nhận thưởng đầu ra 30%, +1 36%, trong 3 lượt. Skill bất kỳ kế tiếp tiêu buff; chỉ skill cũ được hưởng. Nếu skill đó lại hạ địch, cộng nửa mức, tối đa 45% hoặc 54%.
- **Thông số bậc 0 (mô tả trong game):** +12 attack or +22% of base attack, whichever is greater in magnitude. When a skill kills, its next use gains 30% output for 3 turns; another kill by that skill adds half again up to 45%. A basic attack does not consume the buff (2-turn cooldown).
- **Thông số +1 (mô tả trong game):** +15 attack or +27.5% of base attack, whichever is greater in magnitude. When a skill kills, its next use gains 36% output for 3 turns; another kill by that skill adds half again up to 54%. A basic attack does not consume the buff (2-turn cooldown).

#### Oathkeeper's Buckle

- **ID:** `oathkeepers-buckle` · Mới · **Lối xây dựng:** Người bảo vệ aggro cao

- **Cơ chế:** Khiên bằng 20% HP hiện còn sau hit, tồn tại 2 lượt, CD3.
- **Thông số bậc 0 (mô tả trong game):** +10 defense or +20% of base defense, whichever is greater in magnitude. If you had the highest aggro and survive an enemy attack that costs HP while another ally is below half HP, gain 20% of your remaining HP as a shield. the shield lasts 2 turns (3-turn cooldown).
- **Thông số +1 (mô tả trong game):** Không thể nâng tại Forge.

#### Cracked Bloodstone

- **ID:** `cracked-bloodstone` · Mới · **Lối xây dựng:** Chuyển MP thành lá chắn khi bị thương
- **Chỉ số:** Không có; chỉ cơ chế.
- **Kiểu kích hoạt:** Hồi chiêu — 3 lượt của người mang.
- **Cơ chế:** Sau khi sát thương địch khiến người mang còn sống dưới 50% HP tối đa, chuyển lượng MP bằng min(50% of current MP, 15% of current max MP) thành lá chắn theo tỷ lệ 2 HP lá chắn/MP. Trần cấp lá chắn của Artifact này là 50% HP tối đa hiện tại của người mang.
- **Xử lý:** Giữ CD 3 lượt của người mang. Lấy HP hiện tại, HP tối đa, MP hiện tại và MP tối đa sau hành động hoặc nhịp sát thương địch, trước khi chuyển; các mức tối đa hiện tại gồm trang bị và điều chỉnh đang có. Làm tròn xuống lượng MP yêu cầu thành số nguyên và yêu cầu tiêu ít nhất 1 MP. Giới hạn theo MP khả dụng chưa được giữ trước và dung lượng lá chắn thực tế còn lại; không tiêu MP cho lá chắn sẽ bị bỏ đi. Khi dung lượng lá chắn là yếu tố giới hạn, chỉ tiêu số nguyên MP có thể tạo đủ 2 HP lá chắn mỗi MP. Chuyển đổi không phải trả chi phí skill thông thường và không tạo điều kiện hoàn MP. Chỉ riêng lần cấp của món này dùng trần tổng lá chắn người nhận là 50% HP tối đa hiện tại thay cho trần 30% H thông thường. Các nguồn cấp lá chắn khác giữ trần thấp thông thường và không thể mượn ngoại lệ để bù vượt trần đó; tính cả lá chắn hiện có khi đo dung lượng còn lại. Chuyển đổi bằng không hoặc lá chắn đầy không tiêu MP và không bắt đầu hồi chiêu. Trần này áp dụng cho tổng lá chắn sau khi cấp, không phải một bể 50% bổ sung.

#### Hollow Reed

- **ID:** `hollow-reed` · Mới · **Lối xây dựng:** Bình tĩnh và MP
- **Chỉ số:** MP S(20,20).
- **Kiểu kích hoạt:** Hồi chiêu — 2 lượt của người mang.
- **Cơ chế:** Sau khi người mang sống sót qua hành động trực tiếp từ phía địch đã làm mất HP, hồi 6% M MP nếu người mang vẫn Calm sau khi các hiệu ứng Fear của hành động được xử lý.
- **Xử lý:** Calm dùng định nghĩa bậc Fear hiện tại; một lần kích hoạt/hành động địch; đầy MP không tiêu hồi chiêu; sát thương tự gây không kích hoạt.

#### Second-Hand Dial

- **ID:** `second-hand-dial` · Mới · **Lối xây dựng:** Sát thương ổn định và phản kích chậm
- **Chỉ số:** Không có; không tăng SPD thường trực hoặc tạm thời.
- **Kiểu kích hoạt:** Hồi chiêu — 3 lượt của người mang.
- **Cơ chế:** Lợi ích thường trực: mọi sát thương trực tiếp của người mang tăng 15%. Khi CD sẵn sàng, hành động gây sát thương trực tiếp nhận thêm +10% sát thương đối với kẻ địch nhanh hơn người mang, và thêm +15% đối với kẻ địch đã thực sự gây mất HP cho người mang trong vòng đấu này.
- **Xử lý:** Không có thưởng SPD thường trực hoặc tạm thời và không có gói chỉ số riêng. +15% cơ bản vẫn hoạt động khi hồi chiêu. Các thưởng có điều kiện dùng chung CD 3 lượt của người mang và một lần kích hoạt cho toàn bộ hành động, dùng trạng thái sẵn sàng được chốt chung để mỗi mục tiêu đủ điều kiện của hành động nhận đúng điều chỉnh tương ứng. Tổng khi sẵn sàng là +15% nếu không có điều kiện nào, +25% nếu chỉ là kẻ địch nhanh hơn, +30% nếu chỉ là kẻ đã tấn công trước đó và +40% nếu đủ cả hai. Khi CD, mọi mục tiêu chỉ nhận +15% cơ bản. Chỉ bắt đầu CD nếu một đòn có ít nhất một thưởng có điều kiện thực sự làm kẻ địch mất HP; sát thương chỉ có thưởng cơ bản, toàn bộ đòn trượt và đòn chỉ trúng lá chắn không tiêu CD. Dùng SPD thực tế không tính ưu tiên lượt và quy kết mất HP thực tế trong giao tranh/vòng đấu hiện tại, kể cả DoT được quy nguồn cho kẻ địch. Không giảm hồi chiêu skill hoặc yêu cầu hành động sau cùng. Các thưởng cộng trước giới hạn tổng sát thương Artifact thông thường.

#### Ashbound Brooch

- **ID:** `ashbound-brooch` · Mới · **Lối xây dựng:** Tank mang trạng thái phản kích lửa
- **Chỉ số:** DEF D(8,16).
- **Kiểu kích hoạt:** Giới hạn theo phòng — 3 lần kích hoạt/phòng.
- **Cơ chế:** Sau khi người mang chịu sát thương trực tiếp từ địch làm mất HP trong lúc có trạng thái có hại, gây sát thương lửa 35% P cho kẻ tấn công.
- **Xử lý:** Một lần phản kích kết thúc chuỗi/hành động địch; 3 lần kích hoạt/phòng; người mang phải sống sót và mục tiêu vẫn có thể tiếp cận. P dùng giá trị lớn hơn giữa Attack hoặc Magic Power cơ bản, nên trang bị DEF có phản kích hữu dụng cho cả tank vật lý và phép. Sát thương là lửa, chịu phòng vệ lửa thông thường; bản thân không áp dụng Burning. Điều kiện mang trạng thái có hại và phản ứng lửa chủ đích tạo khác biệt với phản kích vật lý vô điều kiện của Thorned Armor. Không bổ sung áp dụng ngẫu nhiên và không có buff cần món khác cung cấp chỉ số làm nền tăng tiến.

#### Alchemist's Stopcock

- **ID:** `alchemists-stopcock` · Mới · **Lối xây dựng:** Vật phẩm tiêu hao
- **Chỉ số:** Không có; chỉ cơ chế.
- **Kiểu kích hoạt:** Giới hạn theo phòng — 3 lần kích hoạt/phòng.
- **Cơ chế:** Item tiêu hao do người mang dùng hồi thêm +40% HP và MP từ các hiệu ứng hồi phục của nó.
- **Xử lý:** Một lần kích hoạt/hành động item; không ảnh hưởng trạng thái, sát thương và item ngoài giao tranh; không thưởng nếu không thể hồi phục.

#### Mourner's Bell

- **ID:** `mourners-bell` · Mới · **Lối xây dựng:** Hỗ trợ khi hạ địch
- **Chỉ số:** Không có; chỉ cơ chế.
- **Kiểu kích hoạt:** Giới hạn theo phòng — 2 lần kích hoạt/phòng.
- **Cơ chế:** Sau khi người mang trực tiếp hạ kẻ địch, giảm 10 Fear cho mọi thành viên còn sống khác trong đội.
- **Xử lý:** Một lần phát hiệu ứng toàn đội kết thúc chuỗi/hành động; người mang không hưởng lợi.

#### Tethered Needle

- **ID:** `tethered-needle` · Mới · **Lối xây dựng:** Lá chắn từ hồi HP

- **Cơ chế:** CD2.
- **Thông số bậc 0 (mô tả trong game):** Shield the first other party member your skill heals for 35% of their actual HP restored (2-turn cooldown).
- **Thông số +1 (mô tả trong game):** Shield the first other party member your skill heals for 43.75% of their actual HP restored (2-turn cooldown).

#### Warden's Key

- **ID:** `wardens-key` · Mới · **Lối xây dựng:** Nhận sát thương thay
- **Chỉ số:** DEF D(10,20).
- **Kiểu kích hoạt:** Hồi chiêu — 2 lượt của người mang.
- **Cơ chế:** Khi người mang nhận thay một hành động trực tiếp từ địch cho thành viên khác, giảm 25% sát thương của hành động đó.
- **Xử lý:** Mọi lần đỡ bắt buộc toàn bộ từ skill hoặc Artifact đều tính; chuyển một phần sát thương không tính. CD bắt đầu trước lần sát thương đầu tiên.

- **Phạm vi chuyên build.** Nhận đòn thay tự nhiên chỉ có Knight; người mang khác cần thêm Artifact nhận thay.

#### Ember Wick

- **ID:** `ember-wick` · Mới · **Lối xây dựng:** Thích nghi Faith

- **Cơ chế:** Skill nhắm địch trả đúng 1 Faith mỗi lần dùng để gán Holy Burn 2 lượt: đơn mục tiêu 100%, diện rộng 80% mỗi mục tiêu. CD2 bắt đầu khi trả; địch đã có dấu không trả lại. Địch chết khi mang dấu hoàn 2 Faith; sát thương trực tiếp người mang tăng 20%, +1 30%.
- **Thông số bậc 0 (mô tả trong game):** Enemy-targeting skills spend 1 Faith once to apply Holy Burn for 2 turns (100% single-target, 80% per AoE target); already marked enemies cost nothing, and no cost is paid if all targets are marked. A marked enemy’s death refunds 2 Faith; your direct damage against it rises by 20% (2-turn cooldown).
- **Thông số +1 (mô tả trong game):** Enemy-targeting skills spend 1 Faith once to apply Holy Burn for 2 turns (100% single-target, 80% per AoE target); already marked enemies cost nothing, and no cost is paid if all targets are marked. A marked enemy’s death refunds 2 Faith; your direct damage against it rises by 30% (2-turn cooldown).

#### Binding Spool

- **ID:** `binding-spool` · Mới · **Lối xây dựng:** Bảo vệ summon

- **Cơ chế:** Unique; cộng một hành động cho summon. Nếu summon chết vì đòn địch, hồi summoner 10% HP; hết hạn hoặc tự mất HP không tính.
- **Thông số bậc 0 (mô tả trong game):** +20 max MP or +18% of base max MP, whichever is greater in magnitude. When an enemy attack kills your summon, heal 10% of base max HP (2-turn cooldown). Your summon gains 1 extra action over its lifespan.
- **Thông số +1 (mô tả trong game):** Không thể nâng tại Forge.

#### Scholar's Insight

- **ID:** `scholars-insight` · Làm lại · **Lối xây dựng:** Phát triển hỗ trợ

- **Cơ chế:** Mọi skill đơn mục tiêu lên đồng đội hồi 6% MP cơ bản của người nhận, +1 8%; CD2.
- **Thông số bậc 0 (mô tả trong game):** When you use a single-ally skill on another ally, restore 6% of their base max MP (2-turn cooldown).
- **Thông số +1 (mô tả trong game):** When you use a single-ally skill on another ally, restore 8% of their base max MP (2-turn cooldown).

#### Vigil Cloth

- **ID:** `vigil-cloth` · Làm lại · **Lối xây dựng:** Bình tĩnh nhờ hồi HP

- **Cơ chế:** CD3; khôi phục độ bền và thời lượng một khiên HP bị hỏng một phần, không áp dụng khiên vỡ, khiên Fear hay khiên tăng trưởng.
- **Thông số bậc 0 (mô tả trong game):** +35 max HP or +16% of base max HP, whichever is greater in magnitude. After an enemy hit, restore one partially damaged HP shield to its original amount and duration (3-turn cooldown).
- **Thông số +1 (mô tả trong game):** +44 max HP or +20% of base max HP, whichever is greater in magnitude. After an enemy hit, restore one partially damaged HP shield to its original amount and duration (3-turn cooldown).

### Unique — 33 món

#### Guardian's Unburnt Ember

- **ID:** `guardians-unburnt-ember` · Làm lại · **Lối xây dựng:** Tự động nhận sát thương thay khi nguy cấp
- **Chỉ số:** DEF D(10,20).
- **Kiểu kích hoạt:** Giới hạn theo phòng — 3 lần kích hoạt/phòng, tối đa 1 lần kích hoạt/vòng đấu; không có hồi chiêu theo lượt của người mang.
- **Cơ chế:** Khi một hành động gây sát thương đơn mục tiêu đủ điều kiện từ địch nhắm vào thành viên còn sống khác có HP hiện tại dưới hẳn 50% HP tối đa, người mang đủ điều kiện nhận thay với xác suất 100% nếu quy tắc này còn lượt dùng trong phòng và chưa kích hoạt trong vòng đấu này. Sau khi hành động nhận thay kết thúc, nếu người mang sống sót, hồi HP cho người mang bằng `1% H + 50% of actual wearer HP lost to that intercepted action` và giảm 5 Fear.
- **Xử lý:** Kiểm tra HP đồng đội ban đầu trước khi nhận thay; đúng 50% không đủ điều kiện. H là HP tối đa cơ bản của người mang theo quy ước tăng tiến. Dùng điều kiện nhận thay thông thường và giới hạn đơn mục tiêu: không chuyển hướng AoE, nhịp DoT, chi phí tự trả, đòn vốn nhắm người mang hoặc đòn đã được chuyển hướng sang chuỗi nhận thay khác. Xác suất 100% nghĩa là không quay thêm xác suất, không có nghĩa đòn đánh không thể trượt hoặc bị né. Giữ và tiêu một lần kích hoạt tại thời điểm cam kết nhận thay kể cả khi đòn sau đó trượt, bị né hoặc được lá chắn hấp thụ hoàn toàn; khóa theo vòng đấu áp dụng cho cả hành động nhận vào, không phải từng đòn. Hồi một lần sau mọi đòn chuyển hướng, dùng tổng HP thực tế người mang mất sau giảm sát thương, lá chắn và chặn sát thương vượt HP còn lại; không mất HP thì chỉ còn thành phần hồi 1% H, và giảm Fear vẫn áp dụng. Làm tròn lượng hồi cuối một lần theo quy trình hồi phục thông thường và giới hạn theo HP thiếu. Không ngăn sát thương chí tử, người mang đã chết không được hồi HP hoặc giảm Fear. Sát thương thông thường ngoài một lần nhận thay đủ điều kiện không kích hoạt hồi phục. Một lần nhận thay đủ điều kiện đã được skill thông thường gán cho người mang này có thể nhận cùng lợi ích đúng một lần, dùng cùng giới hạn vòng đấu/phòng; không chuyển hướng hoặc trả hai lần. Những lần nhận thay khác của skill thông thường vẫn hoạt động khi hết lượt dùng Artifact, nhưng không có hồi phục từ Artifact này. Nhiều người mang đủ điều kiện xử lý theo thứ tự đội, chỉ người thực sự được chọn nhận thay mới tiêu lần kích hoạt. Chỉ đặt lại khóa một lần/vòng khi vòng đấu mới bắt đầu; giữ số lượt phòng đã tiêu qua các vòng, trận, pha, lần lưu và quay lại. Trong phòng có nhiều giao tranh, xác định vòng bằng ID phiên giao tranh cộng số vòng để vòng 1 của trận mới có khóa vòng mới, không phải giới hạn phòng mới. Hồi HP và giảm Fear là một gói kết thúc chuỗi gắn với hành động thực sự nhận thay, không thể kích hoạt thêm hồi phục Artifact.

#### Runner's Ankle Cord

- **ID:** `runners-ankle-cord` · Làm lại · **Lối xây dựng:** Đà hạ địch dựa trên Speed
- **Chỉ số:** SPD +2.
- **Kiểu kích hoạt:** Hồi chiêu — 2 lượt của người mang.
- **Cơ chế:** Sau khi người mang trực tiếp hạ một kẻ địch có SPD hiện tại thấp hơn hẳn SPD người mang ngay trước đòn chí tử, nhận 1 stack đà. Mỗi stack cho +20% Attack cơ bản và +1 SPD, tối đa 2 stack (tổng từ đà +40% Attack cơ bản và +2 SPD).
- **Xử lý:** So sánh SPD thực tế gồm trang bị, điều chỉnh đang có và các stack đà đã giữ; không tính ưu tiên skill chỉ để xếp lượt. Bằng SPD không đủ điều kiện. Mạng hạ trực tiếp đủ điều kiện từ skill/đánh thường/ultimate cấp tối đa một stack mỗi hành động khi Artifact sẵn sàng; mạng từ item, summon, DoT, phản kích hoặc hiệu ứng Artifact không đủ điều kiện. Chỉ bắt đầu hồi chiêu 2 lượt của người mang hiện có khi thực sự nhận stack mới. Các stack cộng tuyến tính theo Attack cơ bản, không nhân với nhau, tồn tại đến hết giao tranh và không hết hạn khi hồi chiêu sẵn sàng. Ở 2 stack, hạ thêm không tăng stack và không bắt đầu/làm mới hồi chiêu. Các bản sao dùng chung một bể stack đà và hồi chiêu. Thay đổi Speed áp dụng cho các thứ tự lượt được chốt sau đó, không bao giờ sắp lại vòng hiện tại; vẫn áp dụng giới hạn tổng Speed dương Artifact thông thường. Kết thúc giao tranh xóa stack đà nhưng không đặt lại đồng hồ hồi chiêu đã lưu của phòng. Tháo Artifact xóa thưởng đà đang có mà không đặt lại hồi chiêu đã lưu; lưu/tải giữ số stack và trạng thái sẵn sàng. SPD +2 thường trực tách biệt với đà; không cộng HP thêm. Bỏ điều kiện hạ trước lượt kẻ địch, cấp lá chắn và hiệu ứng +2 SPD tạm thời trước đây.

#### Surgeon's Hook

- **ID:** `surgeons-hook` · Mới · **Lối xây dựng:** Kéo dài Bleeding và stack thứ sáu
- **Chỉ số:** Không có; chỉ cơ chế.
- **Kiểu kích hoạt:** Hồi chiêu — 3 lượt của người mang cho phần kích hoạt kéo dài/áp dụng; quyền tăng trần stack Bleeding cá nhân tồn tại thường trực khi trang bị.
- **Cơ chế:** Người mang có thể áp dụng Bleeding đến tổng 6 stack trên mục tiêu thay vì mặc định toàn cục 5. Sau khi hành động trực tiếp của người mang làm kẻ địch Bleeding mất HP, kéo dài Bleeding thêm 1 nhịp, tối đa 3 nhịp còn lại. Nếu mục tiêu đó có đúng 5 stack Bleeding sau khi hành động thông thường kết thúc, thử áp dụng thêm 1 stack Bleeding để tạo stack thứ sáu.
- **Xử lý:** Định nghĩa Bleeding toàn cục vẫn là 5; đánh giá trần stack có xét nguồn cấp riêng người mang +1 sức chứa cho chính những lần áp dụng Bleeding của họ, gồm skill/nguồn khi đánh trúng thông thường và lần áp dụng kích hoạt từ món này. Summon và nhân vật khác không thừa hưởng quyền đó. Trần cá nhân là tổng 6 stack trên mục tiêu, không phải 6 stack mỗi nguồn đóng góp; nhiều Hook không nâng lên 7. Các nguồn khác vẫn chỉ được thêm đến 5 và không được xóa stack thứ sáu hiện có khi làm mới. Quyền này không bỏ qua miễn nhiễm, kháng hoặc giới hạn thời lượng. Các stack đã có không cần bắt nguồn từ người mang để thêm stack thứ sáu. Nếu hành động thông thường đã tự áp dụng stack 6, hiệu ứng Artifact không thêm stack nữa. Hiệu ứng CD 3 chọn một mục tiêu đủ điều kiện còn sống/hành động; kéo dài và lần thử stack thứ sáu nếu có tạo thành một lần kích hoạt. Stack thêm yêu cầu 2 nhịp còn lại theo quy tắc họ/stack thông thường. Ở số stack khác đúng 5, hiệu ứng chỉ kéo dài thời lượng; khi thời lượng đã chạm trần và không có lần thử stack thứ sáu hợp lệ thì không tiêu lần kích hoạt hoặc CD. Lần thử stack hợp lệ bị kháng vẫn tiêu lần kích hoạt. Quyền trần cá nhân không bị vô hiệu trong lúc hồi chiêu hiệu ứng đó. Nếu tháo món, stack thứ sáu đã áp dụng vẫn còn đến khi bị tiêu/hết hạn thông thường, nhưng những lần thêm sau mất quyền cá nhân; không ép gây nhịp sát thương hoặc xóa stack. Giữ nguồn từng stack và đánh giá quyền trần qua lưu/tải.

- **Phạm vi sử dụng:** Nhiều người đánh trực tiếp kéo dài được Bleeding có sẵn và bổ sung stack thứ sáu cá nhân; class mở điều kiện tự nhiên trong đội là Ninja, không phải mọi class vật lý. Giữ cơ chế người dùng chốt: trần chung5/cá nhân6/CD3 và hiển thị phụ thuộc đội hình.

#### Spiked Cloak

- **ID:** `spiked-cloak` · Làm lại · **Lối xây dựng:** Phản kích

- **Cơ chế:** Phản đòn bằng 50% ATK cơ bản, +1 là 60%, kèm Bleeding 2 lượt.
- **Thông số bậc 0 (mô tả trong game):** +12 defense or +24% of base defense, whichever is greater in magnitude. After an enemy attack takes your HP, strike the attacker for 50% of base Attack as physical damage. Also apply Bleeding for 2 turns (2-turn cooldown).
- **Thông số +1 (mô tả trong game):** +15 defense or +30% of base defense, whichever is greater in magnitude. After an enemy attack takes your HP, strike the attacker for 60% of base Attack as physical damage. Also apply Bleeding for 2 turns (2-turn cooldown).

#### Serpent Ring

- **ID:** `serpent-ring` · Làm lại · **Lối xây dựng:** Lợi ích từ Poison

- **Cơ chế:** Tăng sát thương lên mọi loại Poison 20%, +1 30%, CD3; mỗi lượt chọn ngẫu nhiên một địch để gán Poison II.
- **Thông số bậc 0 (mô tả trong game):** Deal 20% more direct damage to a Poisoned enemy (3-turn cooldown). At turn start, apply Poisoned II to one random enemy for 2 ticks (no cooldown).
- **Thông số +1 (mô tả trong game):** Deal 30% more direct damage to a Poisoned enemy (3-turn cooldown). At turn start, apply Poisoned II to one random enemy for 2 ticks (no cooldown).

#### Thunder Totem

- **ID:** `thunder-totem` · Làm lại · **Lối xây dựng:** Áp lực phép

- **Cơ chế:** Dùng MAG hiện tại; xác suất Stun 10%, +1 là 12%.
- **Thông số bậc 0 (mô tả trong game):** +12 magic power or +20% of base magic power, whichever is greater in magnitude. At the start of your turn, strike a random reachable enemy for 60% of current Magic Power as lightning damage. The target has 10% chance to receive Stunned (2-turn cooldown).
- **Thông số +1 (mô tả trong game):** +15 magic power or +25% of base magic power, whichever is greater in magnitude. At the start of your turn, strike a random reachable enemy for 75% of current Magic Power as lightning damage. The target has 12% chance to receive Stunned (2-turn cooldown).

#### Armor of Wholeness

- **ID:** `armor-of-wholeness` · Làm lại · **Lối xây dựng:** Cân bằng

- **Cơ chế:** Tạo bảo hộ đầu lượt, hết cuối lượt; giảm hai hit trực tiếp đầu 25%, +1 là 30%, CD3.
- **Thông số bậc 0 (mô tả trong game):** +8 attack or +12% of base attack, whichever is greater in magnitude. +8 defense or +14% of base defense, whichever is greater in magnitude. +40 max HP or +16% of base max HP, whichever is greater in magnitude. Reduce the first 2 direct enemy hits by 25% during the next 1 turn (3-turn cooldown).
- **Thông số +1 (mô tả trong game):** +10 attack or +15% of base attack, whichever is greater in magnitude. +10 defense or +17.5% of base defense, whichever is greater in magnitude. +50 max HP or +20% of base max HP, whichever is greater in magnitude. Reduce the first 2 direct enemy hits by 30% during the next 1 turn (3-turn cooldown).

#### Bloodthirsty Blade

- **ID:** `bloodthirsty-blade` · Làm lại · **Lối xây dựng:** Tự duy trì nhờ vết thương

- **Cơ chế:** Hồi máu kể cả khi đầy HP và chỉ tiêu một stack Bleeding còn ít nhịp nhất.
- **Thông số bậc 0 (mô tả trong game):** +12 attack or +22% of base attack, whichever is greater in magnitude. After a physical hit takes HP from an enemy with Bleeding, consume the stack with the fewest remaining ticks and heal 10% of base max HP. This can trigger at full HP (3-turn cooldown).
- **Thông số +1 (mô tả trong game):** Không thể nâng tại Forge.

#### Phantom Step

- **ID:** `phantom-step` · Làm lại · **Lối xây dựng:** Né chắc chắn một đòn và đánh trả

- **Cơ chế:** Giữ né bắt buộc cũ; sau khi né đánh dấu kẻ tấn công 2 lượt, đòn của người mang vào lượt kế tiếp thêm 60%, +1 là 90% chỉ số tấn công cơ bản cao hơn.
- **Thông số bậc 0 (mô tả trong game):** Evade an eligible enemy hit, then mark the attacker with Marked for 2 turns; your next-turn strike against it gains 60% of your higher base offense (3-turn cooldown).
- **Thông số +1 (mô tả trong game):** Evade an eligible enemy hit, then mark the attacker with Marked for 2 turns; your next-turn strike against it gains 90% of your higher base offense (3-turn cooldown).

#### Bundle of Undelivered Letters

- **ID:** `bundle-of-undelivered-letters` · Làm lại · **Lối xây dựng:** Giữ bình tĩnh cho đội

- **Cơ chế:** Skill buff đồng đội giảm Fear nhận trong một lượt từ 30% đến 60% theo độ sâu, +1 từ 35% đến 70%. Cả đội giảm mất Faith 20%, không cộng dồn bản sao.
- **Thông số bậc 0 (mô tả trong game):** When you buff an ally, reduce their Fear gain by 30% for 1 turn, up to 60% (no cooldown). Reduce Faith lost by the party by 20%; duplicate copies do not stack.
- **Thông số +1 (mô tả trong game):** When you buff an ally, reduce their Fear gain by 35% for 1 turn, up to 70% (no cooldown). Reduce Faith lost by the party by 20%; duplicate copies do not stack.

#### Torn Ritual Page

- **ID:** `torn-ritual-page` · Làm lại · **Lối xây dựng:** Thanh tẩy

- **Cơ chế:** CD2.
- **Thông số bậc 0 (mô tả trong game):** +14 magic power or +24% of base magic power, whichever is greater in magnitude. After a skill cleanses an ally, recover 2% of base max MP per remaining turn removed, up to 10% (2-turn cooldown).
- **Thông số +1 (mô tả trong game):** Không thể nâng tại Forge.

#### Guardian's Scale

- **ID:** `guardians-scale` · Làm lại · **Lối xây dựng:** Luân phiên chống chịu
- **Chỉ số:** DEF D(14,26).
- **Kiểu kích hoạt:** Hồi chiêu — 2 lượt của người mang.
- **Cơ chế:** Sau khi người mang sống sót qua hành động trực tiếp từ địch đã làm mất HP, nhận +35% Defense cơ bản đến cuối lượt theo lịch tiếp theo của người mang.
- **Xử lý:** Không giảm sát thương hành động đã kích hoạt; buff của chính món này không cộng dồn.

#### Cracked Spiral Stone

- **ID:** `cracked-spiral-stone` · Làm lại · **Lối xây dựng:** Tài nguyên đầu trận
- **Chỉ số:** MP S(30,26).
- **Kiểu kích hoạt:** Giới hạn theo phòng — 3 lần kích hoạt/phòng.
- **Cơ chế:** Skill có trả MP dùng khi còn ít nhất 70% MP tối đa tiêu ít hơn 35% MP.
- **Xử lý:** Điều kiện dùng MP trước khi trả; đánh giá giảm chi phí trước khi giữ tài nguyên; chi phí dương tối thiểu 1.

#### Waystone Shard

- **ID:** `waystone-shard` · Làm lại · **Lối xây dựng:** Sống sót theo cốt truyện

- **Cơ chế:** Đầu phòng hồi trực tiếp 15% HP đã mất và nhận 15 khiên Fear trong 3 lượt.
- **Thông số bậc 0 (mô tả trong game):** +30 max HP or +14% of base max HP, whichever is greater in magnitude. At room start, restore 15% of missing HP directly (no cooldown). At room start, gain 15 Fear shield for 3 turns (no cooldown).
- **Thông số +1 (mô tả trong game):** Không thể nâng tại Forge.

#### Torn Lock-Plate

- **ID:** `torn-lock-plate` · Làm lại · **Lối xây dựng:** Phòng vệ thanh tẩy

- **Cơ chế:** Sau sát thương nhận được tạo khiên 1% HP tối đa hiện tại; mỗi lần vỡ tăng dung lượng 20%, +1 22,5%, trần lần lượt 50% và 60% HP cơ bản. Khiên mới không hấp thụ phần còn lại của cùng hit.
- **Thông số bậc 0 (mô tả trong game):** +10 defense or +18% of base defense, whichever is greater in magnitude. After incoming damage, gain a shield equal to 1% of current max HP. When it breaks, create another; each break raises its capacity by 20%, up to 50% of base max HP (no cooldown).
- **Thông số +1 (mô tả trong game):** +13 defense or +22.5% of base defense, whichever is greater in magnitude. After incoming damage, gain a shield equal to 1% of current max HP. When it breaks, create another; each break raises its capacity by 22.5%, up to 60% of base max HP (no cooldown).

#### Worn Chalk Stub

- **ID:** `worn-chalk-stub` · Làm lại · **Lối xây dựng:** Nhịp độ thanh tẩy

- **Cơ chế:** Sau hồi máu, giảm 1 CD skill thường dài nhất của người nhận và tăng 20% đầu ra skill đó chỉ trong vòng sau.
- **Thông số bậc 0 (mô tả trong game):** +12 magic power or +20% of base magic power, whichever is greater in magnitude. When you heal an ally, reduce their longest regular skill cooldown by 1 and raise that skill’s output by 20% for the next 1 round (2-turn cooldown).
- **Thông số +1 (mô tả trong game):** Không thể nâng tại Forge.

#### Censer of Ash

- **ID:** `censer-of-ash` · Làm lại · **Lối xây dựng:** Pháp sư debuff
- **Chỉ số:** MAG S(16,28).
- **Kiểu kích hoạt:** Giới hạn theo phòng — 3 lần kích hoạt/phòng.
- **Cơ chế:** Skill gây sát thương phép có trả MP lên kẻ địch đang có debuff nhận +15% sát thương cho mỗi họ trạng thái có hại khác nhau, tối đa +45%.
- **Xử lý:** Một mục tiêu/hành động; chốt số họ trạng thái trước đòn đầu; rank mạnh hơn không phải họ thứ hai.

#### Signal Whistle

- **ID:** `signal-whistle` · Làm lại · **Lối xây dựng:** Hỗ trợ tập hợp đội
- **Chỉ số:** SPD +3.
- **Kiểu kích hoạt:** Hồi chiêu — 3 lượt của người mang.
- **Cơ chế:** Sau khi người mang thực sự giảm Fear cho các thành viên khác bằng skill thông thường, truyền cảm hứng cho một người nhận có skill gây sát thương trực tiếp thông thường đã xếp lệnh trong vòng này: hành động gây sát thương trực tiếp tiếp theo của họ nhận +30% sát thương.
- **Xử lý:** Giữ CD 3 lượt của người mang và SPD+3. Trong số người nhận khác còn sống đã thực sự giảm Fear, ưu tiên người có hành động gây sát thương đủ điều kiện đã xếp nhưng chưa thực hiện; nếu không có, cho phép người đã thực hiện hành động đủ điều kiện trong vòng này, để Acolyte Prayer chậm hơn vẫn có thể giúp Rogue ở vòng tiếp theo. Xác định điều kiện gây sát thương trực tiếp từ mục tiêu/hiệu ứng được xử lý của hành động đã chọn, không dựa vào định nghĩa skill chứa nhánh gây sát thương chỉ lên địch nhưng không dùng: Purify nhắm đồng đội không phải đòn tấn công. Loại item, lệnh summon và hành động được xử lý không gây sát thương. Trong nhóm ưu tiên, chọn giá trị công phù hợp cao nhất của hành động đã xếp, rồi thứ tự đội; hiệu ứng lai dùng quy tắc công thực tế của chúng. Không có người nhận hợp lệ hoặc đã giữ cảm hứng cùng ID thì không CD. Buff chờ duy nhất được tiêu bởi hành động thông thường tiếp theo thực sự gây mất HP của người nhận, tăng toàn bộ sát thương của hành động, và hết hạn sau 2 lượt theo lịch của người nhận hoặc hết giao tranh; không tiêu cho hồi HP, đòn trượt hoặc hành động chỉ trúng lá chắn. Không cộng dồn/làm mới. Nhờ đó buff sớm của Knight Rally vẫn hữu ích mà không giả định Acolyte Prayer được cộng Speed ưu tiên buff.

#### Threshold Salt Pouch

- **ID:** `threshold-salt-pouch` · Làm lại · **Lối xây dựng:** Phòng vệ toàn đội

- **Cơ chế:** Sau thanh tẩy, tạo khiên cho từng thành viên còn sống bằng 15% HP tối đa của người mang trong 1 lượt.
- **Thông số bậc 0 (mô tả trong game):** +10 defense or +18% of base defense, whichever is greater in magnitude. After a skill cleanses a party member, shield each living party member for 15% of your max HP for 1 turn (2 per room).
- **Thông số +1 (mô tả trong game):** Không thể nâng tại Forge.

#### Ossuary Lantern

- **ID:** `ossuary-lantern` · Mới · **Lối xây dựng:** Lợi ích từ cái chết của địch chịu DoT

- **Cơ chế:** Địch chết bởi mọi DoT trừ Hex đều đủ điều kiện.
- **Thông số bậc 0 (mô tả trong game):** +14 magic power or +24% of base magic power, whichever is greater in magnitude. When an enemy dies while suffering any damage-over-time status except Hexed, strike another for 60% of base Magic Power as magic damage (2 per room).
- **Thông số +1 (mô tả trong game):** +18 magic power or +30% of base magic power, whichever is greater in magnitude. When an enemy dies while suffering any damage-over-time status except Hexed, strike another for 75% of base Magic Power as magic damage (2 per room).

#### Red Glass Ampoule

- **ID:** `red-glass-ampoule` · Mới · **Lối xây dựng:** Kết liễu bằng Bleeding

- **Cơ chế:** Thưởng kết liễu 40%, +1 55%; tiêu một stack Bleeding, +1 hai stack. CD4; chỉ tiêu khi thưởng đổi hit thành kết liễu hoặc phá thanh HP hiện tại.
- **Thông số bậc 0 (mô tả trong game):** Spend 1 Bleeding stack for 40% more direct damage only if it lets the same hit finish the current HP bar (4-turn cooldown).
- **Thông số +1 (mô tả trong game):** Spend 2 Bleeding stacks for 55% more direct damage only if it lets the same hit finish the current HP bar (4-turn cooldown).

#### Pallbearer's Chain

- **ID:** `pallbearers-chain` · Mới · **Lối xây dựng:** Hỗ trợ bảo vệ
- **Chỉ số:** DEF D(14,24); HP S(35,12).
- **Kiểu kích hoạt:** Hồi chiêu — 3 lượt của người mang.
- **Cơ chế:** Sau khi người mang mất HP và sống sót qua lần đỡ bắt buộc toàn bộ, hồi cho chính người mang 12% HP cơ bản.
- **Xử lý:** Đỡ bắt buộc từ skill hoặc Artifact đều tính; chuyển một phần sát thương không tính.

- **Phạm vi chuyên build.** Nhận đòn thay tự nhiên chỉ có Knight; hiệu ứng hồi HP không tự tạo điều kiện bảo vệ.

#### Hourkeeper's Eye

- **ID:** `hourkeepers-eye` · Mới · **Lối xây dựng:** Người đánh chậm
- **Chỉ số:** ATK S(8,14).
- **Kiểu kích hoạt:** Hồi chiêu — 2 lượt của người mang.
- **Cơ chế:** Sau khi người mang trực tiếp gây sát thương lên kẻ địch đã bắt đầu lượt, khiến kẻ địch đó nhận thêm +25% sát thương trực tiếp đến hết vòng đấu tiếp theo.
- **Xử lý:** Mục tiêu đủ điều kiện đầu tiên/hành động; hiệu ứng dễ tổn thương của chính món này không cộng dồn; trạng thái kết thúc chuỗi kích hoạt.

#### Surgeon's Ledger

- **ID:** `surgeons-ledger` · Mới · **Lối xây dựng:** Hồi HP cho đồng đội chịu trạng thái có hại
- **Chỉ số:** Không có; chỉ cơ chế.
- **Kiểu kích hoạt:** Hồi chiêu — 3 lượt người mang.
- **Cơ chế:** Skill hồi HP nhắm tới thành viên đang chịu trạng thái có hại được +40% lượng hồi cho người đó, sau đó xóa trạng thái có hại lâu nhất của họ.
- **Xử lý:** Người nhận đủ điều kiện đầu tiên trong mỗi hành động; phải thực sự hồi được HP; thanh tẩy diễn ra sau khi hồi.

#### Sealed Retort

- **ID:** `sealed-retort` · Mới · **Lối xây dựng:** Pháp sư Poison
- **Chỉ số:** MAG S(12,22); MP S(18,14).
- **Kiểu kích hoạt:** Giới hạn theo phòng — 3 lần kích hoạt/phòng.
- **Cơ chế:** Sau khi người mang thực sự gây Poison lên kẻ địch bằng skill có tiêu hao MP, hoàn lại 50% MP thực trả cho skill đó, tối đa 8% M.
- **Xử lý:** Hoàn một lần/hành động; loại trừ Poison từ Artifact/nội tại/Ability; làm mới mà không thay đổi trạng thái không tính là lần áp dụng mới; không hoàn vượt MP thực trả.

- **Phạm vi sử dụng:** Gói chỉ số hẹp trong thực tế, không phải điều kiện khóa cứng một class: Doctor và Rogue gán Poison bằng skill, nhưng Rogue không nhận phần MAG. Có thể xét skill trực tiếp tốn MP làm mất HP mục tiêu đã Poison để mở build phối hợp Poison cho Mage/Warlock/Jester; giữ trần theo MP thực trả.

#### Mirrored Buckle

- **ID:** `mirrored-buckle` · Mới · **Lối xây dựng:** Tái tạo lá chắn

- **Cơ chế:** Một lần mỗi phòng, khi không có khiên và một hit địch trúng, tạo khiên bằng 120% sát thương HP của hit đó.
- **Thông số bậc 0 (mô tả trong game):** +12 defense or +22% of base defense, whichever is greater in magnitude. If you have no shield, after one enemy hit costs HP gain a shield equal to 120% of HP lost, up to 30% of base max HP (when HP is 100% or lower) (1 per room).
- **Thông số +1 (mô tả trong game):** Không thể nâng tại Forge.

#### Famine Cup

- **ID:** `famine-cup` · Mới · Bị nguyền · **Lối xây dựng:** Phân bổ mana không dựa vào bình hồi
- **Chỉ số:** MP S(25,26).
- **Kiểu kích hoạt:** Hồi chiêu — 2 lượt người mang.
- **Cơ chế:** Khi Artifact sẵn sàng, skill có tiêu hao MP dùng lúc còn dưới 40% MP tối đa sẽ tốn ít hơn 40% MP. Lời nguyền: người mang không thể hồi MP từ bất kỳ hiệu ứng bắt nguồn từ vật phẩm tiêu hao nào, bất kể ai sử dụng vật phẩm.
- **Xử lý:** Giữ CD 2 lượt người mang sau lần giảm chi phí thành công, chi phí dương tối thiểu 1 và giới hạn giảm chi phí chung của Artifact. So sánh MP hiện tại trước khi trả; không thực sự tiết kiệm thì không bắt đầu CD. Bất lợi liên tục này chỉ chặn hồi MP, bao gồm hồi tức thời, toàn đội và định kỳ bắt nguồn từ vật phẩm tiêu hao do người mang hoặc đồng đội sử dụng. Hồi HP và hiệu ứng vật phẩm không liên quan MP vẫn hoạt động. Skill thông thường, hồi từ Ability/Artifact, nghỉ ngơi và hồi MP khi lên cấp giữ quy tắc bình thường. Không tiêu bình chỉ hồi MP đơn mục tiêu lên người mang này; hiển thị lý do trong UI chọn mục tiêu. Vật phẩm dùng cho người nhận/hiệu ứng hợp lệ khác vẫn có thể thực thi nhưng không hồi MP cho người mang. Giữ thông tin nguồn vật phẩm tiêu hao qua trạng thái định kỳ để đồng đội hoặc hiệu ứng trễ không vượt qua lời nguyền. Như vậy ngay cả pháp sư thuần sát thương cũng phải trả giá thực sự về khả năng tiếp cận tài nguyên; không đòi hỏi một hành động hỗ trợ vô ích.

#### Choirmaster's Baton

- **ID:** `choirmasters-baton` · Mới · **Hướng build:** Điều phối summon định kỳ

- **Cơ chế:** Giữ bậc 0; không có hồ sơ +1 và không nâng tại Forge. Bản lưu +1 cũ phải tiếp tục tải được.
- **Thông số bậc 0 (mô tả trong game):** +12 magic power or +20% of base magic power, whichever is greater in magnitude. At turn start with an active summon, amplify native summon damage and healing by 25% plus 5% for each additional living summon. Totem buffs gain half that bonus until your next turn starts (3-turn cooldown).
- **Thông số +1 (mô tả trong game):** Không thể nâng tại Forge.

#### Leaden Mantle

- **ID:** `leaden-mantle` · Mới · Bị nguyền · **Lối xây dựng:** Tank chậm bị nguyền
- **Chỉ số:** DEF D(18,32); SPD -3.
- **Kiểu kích hoạt:** Hồi chiêu — 3 lượt người mang.
- **Cơ chế:** Khi bị sát thương trực tiếp của địch nhắm tới lúc dưới 40% HP tối đa, người mang giảm 35% sát thương hành động đó; luôn nhận ít hơn 20% hồi HP từ skill.
- **Xử lý:** Bất lợi Speed và hồi HP của lời nguyền tồn tại liên tục; kiểm tra điều kiện ở cấp hành động trước lần gây sát thương đầu tiên.

#### Borrowed Breath

- **ID:** `borrowed-breath` · Mới · Bị nguyền · **Lối xây dựng:** Pháp sư máu bị nguyền
- **Chỉ số:** Không có; chỉ cơ chế.
- **Kiểu kích hoạt:** Giới hạn theo phòng — 3 lần kích hoạt/phòng.
- **Cơ chế:** Skill gây sát thương có tiêu hao MP được +45% sát thương trực tiếp, đổi lại trả thêm lượng HP bằng 3% H.
- **Xử lý:** Bị nguyền; trả HP trước hiệu ứng và không được tự gây chết; không dùng được nếu không thể giữ lại 1 HP; không kích hoạt các cơ chế nhận sát thương từ địch.

#### Sleepless Watch

- **ID:** `sleepless-watch` · Mới · **Lối xây dựng:** Đảm bảo hành động trước Fear

- **Cơ chế:** Khi ngăn mất lượt vì Fear, đồng thời khóa tăng Fear trong lượt hiện tại, +1 đến hết lượt tiếp theo; Fear vẫn có thể giảm. CD3 và áp dụng cả ultimate.
- **Thông số bậc 0 (mô tả trong game):** When Fear would cost you an action, keep it. Fear cannot increase for 1 turn from this trigger; Fear can still decrease (3-turn cooldown).
- **Thông số +1 (mô tả trong game):** When Fear would cost you an action, keep it. Fear cannot increase for 2 turns from this trigger; Fear can still decrease (3-turn cooldown).

#### Fused Twin Coins

- **ID:** `fused-twin-coins` · Làm lại · **Lối xây dựng:** Phối hợp tập trung mục tiêu

- **Cơ chế:** Liên kết ngẫu nhiên một đồng đội khác. Mỗi vòng chuyển 50% sát thương trước DEF của toàn bộ một hành động địch sang người mang; mỗi bên dùng phòng thủ riêng. Một bên chết kết thúc liên kết; không tính DoT hoặc đỡ đòn bắt buộc.
- **Thông số bậc 0 (mô tả trong game):** +12 attack or +18% of base attack, whichever is greater in magnitude. +10 defense or +18% of base defense, whichever is greater in magnitude. At room start, link one random other living character. Transfer 50% of a linked ally’s incoming direct damage to you before Defense, once per round; you take it through your own Defense. Death ends the link for that room; damage over time is excluded (no cooldown).
- **Thông số +1 (mô tả trong game):** +15 attack or +22.5% of base attack, whichever is greater in magnitude. +12 defense or +22.5% of base defense, whichever is greater in magnitude. At room start, link one random other living character. Transfer 50% of a linked ally’s incoming direct damage to you before Defense, once per round; you take it through your own Defense. Death ends the link for that room; damage over time is excluded (no cooldown).

#### Covenant of Ashes

- **ID:** `covenant-of-ashes` · Mới · **Lối xây dựng:** Faith thấp
- **Chỉ số:** MAG S(18,26).
- **Kiểu kích hoạt:** Giới hạn theo phòng — 3 lần kích hoạt/phòng.
- **Cơ chế:** Skill có tiêu hao MP được thực thi lúc Faith dưới 40 nhận +35% sát thương trực tiếp và +35% hồi HP từ skill.
- **Xử lý:** Một lần kích hoạt bao phủ toàn bộ hành động; chụp Faith tại thời điểm thực thi; không tạo Faith. Muốn tiêu một lần kích hoạt trong phòng, ít nhất một thành phần sát thương trực tiếp đã xử lý hoặc hồi HP hữu hiệu từ skill phải thực sự hưởng phần tăng. Hành động thuần trạng thái, chỉ triệu hồi hoặc không có đầu ra đủ điều kiện không tiêu lượt dùng, kể cả khi Faith thấp.

### Epic — 14 món

#### Festering Reliquary

- **ID:** `festering-reliquary` · Mới · Bị nguyền · **Lối xây dựng:** Kháng DoT, tự chịu trạng thái và phát tán

- **Cơ chế:** Giảm sát thương DoT 50%.
- **Thông số bậc 0 (mô tả trong game):** +45 max HP or +20% of base max HP, whichever is greater in magnitude. At the start of your turn, a 60% chance to inflict one of Poisoned, Burning, Acid Burn, Bleeding, Agony, Hexed on yourself for 2 ticks. A successful affliction spreads to all reachable enemies (1-turn cooldown). Take 50% less damage over time.
- **Thông số +1 (mô tả trong game):** Không thể nâng tại Forge.

#### Crown of Destruction

- **ID:** `crown-of-destruction` · Làm lại · **Lối xây dựng:** Tấn công diện rộng

- **Cơ chế:** Sát thương thêm của ultimate là lửa và chịu DEF cùng kháng lửa.
- **Thông số bậc 0 (mô tả trong game):** +18 attack or +24% of base attack, whichever is greater in magnitude. After an ultimate, strike all reachable enemies for 70% of your higher base offense as fire damage (4-turn cooldown).
- **Thông số +1 (mô tả trong game):** +22 attack or +30% of base attack, whichever is greater in magnitude. After an ultimate, strike all reachable enemies for 87.5% of your higher base offense as fire damage (4-turn cooldown).

#### Immortal Heart

- **ID:** `immortal-heart` · Làm lại · **Lối xây dựng:** Cầm cự cuối cùng

- **Cơ chế:** Khi HP vừa xuống dưới 40%, tạo khiên 3 lượt và bắt đầu CD; chỉ giảm sát thương khi còn khiên.
- **Thông số bậc 0 (mô tả trong game):** +12 defense or +18% of base defense, whichever is greater in magnitude. +80 max HP or +30% of base max HP, whichever is greater in magnitude. When HP crosses below 40%, gain a shield equal to 25% of base max HP for 3 turns (when HP is 40% or lower) (4-turn cooldown). While shielded, take 25% less direct damage (no cooldown).
- **Thông số +1 (mô tả trong game):** +15 defense or +22.5% of base defense, whichever is greater in magnitude. +100 max HP or +37.5% of base max HP, whichever is greater in magnitude. When HP crosses below 40%, gain a shield equal to 30% of base max HP for 3 turns (when HP is 40% or lower) (4-turn cooldown). While shielded, take 29.41% less direct damage (no cooldown).

#### Reaper's Covenant

- **ID:** `reapers-covenant` · Làm lại · **Lối xây dựng:** Duy trì sức bền bằng kết liễu

- **Cơ chế:** Tích phần hồi dư từ hồi máu khi tự hạ địch của món; xóa tích lũy cuối phòng.
- **Thông số bậc 0 (mô tả trong game):** +14 attack or +22% of base attack, whichever is greater in magnitude. After directly killing an enemy, recover 12% of base max HP and gain unused healing as a shield up to 10% of base max HP. Excess healing is banked for this room and can strengthen a later kill shield; the bank clears when the room ends (3 per room).
- **Thông số +1 (mô tả trong game):** +18 attack or +27.5% of base attack, whichever is greater in magnitude. After directly killing an enemy, recover 15% of base max HP and gain unused healing as a shield up to 12.5% of base max HP. Excess healing is banked for this room and can strengthen a later kill shield; the bank clears when the room ends (3 per room).

#### Eternal Scholar's Tome

- **ID:** `eternal-scholars-tome` · Làm lại · **Lối xây dựng:** Chuyển tài nguyên cho đội

- **Cơ chế:** Skill trúng địch có 80% khóa skill 1 lượt, CD3, không áp lên boss. Mỗi lần khóa thành công hoàn đội 2% MP cơ bản và người mang 3%; +1 là 2,5% và 3,75%, không cộng chồng hai mức.
- **Thông số bậc 0 (mô tả trong game):** +25 max MP or +20% of base max MP, whichever is greater in magnitude. +16 magic power or +24% of base magic power, whichever is greater in magnitude. Your skill hits against enemies have 80% chance to seal each target’s skills for 1 turn (not bosses); each success restores 2% of each ally’s base max MP and 3% of yours (3-turn cooldown).
- **Thông số +1 (mô tả trong game):** +31 max MP or +25% of base max MP, whichever is greater in magnitude. +20 magic power or +30% of base magic power, whichever is greater in magnitude. Your skill hits against enemies have 80% chance to seal each target’s skills for 1 turn (not bosses); each success restores 2.5% of each ally’s base max MP and 3.75% of yours (3-turn cooldown).

#### Snapped Ritual Blade

- **ID:** `snapped-ritual-blade` · Làm lại · **Lối xây dựng:** Tận dụng phá giáp

- **Cơ chế:** Đánh dấu địch ngẫu nhiên đầu phòng, chuyển dấu khi địch chết. Đòn tốn phí vào mục tiêu được thưởng; giảm nửa thưởng với boss/elite.
- **Thông số bậc 0 (mô tả trong game):** +18 attack or +30% of base attack, whichever is greater in magnitude. Mark one random enemy with Marked; choose another when it dies (no cooldown). Deal 40% more direct damage to the enemy marked with Marked; half bonus against bosses and elites (2-turn cooldown).
- **Thông số +1 (mô tả trong game):** +23 attack or +37.5% of base attack, whichever is greater in magnitude. Mark one random enemy with Marked; choose another when it dies (no cooldown). Deal 50% more direct damage to the enemy marked with Marked; half bonus against bosses and elites (2-turn cooldown).

#### Stormglass Orb

- **ID:** `stormglass-orb` · Làm lại · **Lối xây dựng:** Nhịp tấn công phép
- **Chỉ số:** MAG S(20,30).
- **Kiểu kích hoạt:** Hồi chiêu — 2 lượt người mang.
- **Cơ chế:** Sau khi người mang thực thi skill sát thương phép có tiêu hao MP và còn kẻ địch sống sót sau khi chịu sát thương, đánh mục tiêu đầu tiên như vậy bằng sát thương sét 70% G.
- **Xử lý:** Không chuyển sang kẻ địch chưa chịu sát thương; đòn đánh kết chuỗi.

#### Unbroken Seal

- **ID:** `unbroken-seal` · Làm lại · **Lối xây dựng:** Phòng vệ trước Fear
- **Chỉ số:** DEF D(14,24); HP S(40,16).
- **Kiểu kích hoạt:** Hồi chiêu — 4 lượt người mang.
- **Cơ chế:** Sau một lần tăng Fear dương thông thường trong giao chiến, bao gồm áp lực môi trường theo vòng đấu hoặc hành động của địch, khiến người mang có ít nhất70 Fear, giảm Fear của người mang đi25 và hủy lần áp dụng trạng thái có hại từ địch tiếp theo vốn sẽ trúng trước cuối lượt người mang kế tiếp.
- **Xử lý:** Giữ CD 4 lượt người mang, bộ DEF/HP và một lượt hủy đang chờ. Đánh giá sau cập nhật Fear thông thường thực tế, rồi thực hiện giảm Fear và chuẩn bị ấn hủy một lần. Bao gồm applyRoundFear vì đây là áp lực giao chiến thật ngay cả khi người mang không bị đánh trực tiếp. Loại trừ chi phí Artifact tự trả, gánh nặng chuyển từ Heavy Guilt và sự kiện Fear kết chuỗi bắt nguồn từ Artifact để tránh vòng lặp giảm/chuyển. Kháng trạng thái có hại thông thường được xử lý trước khi tiêu lượt hủy; không đảo ngược một lượt đã mất trước đó. Lượt hủy chưa dùng không được cộng dồn/làm mới; giảm Fear vẫn có thể là lợi ích hữu hiệu của gói. Không mặc định giảm Fear thô giúp Paladin vốn miễn ảnh hưởng Fear; class khác có thể tránh phạt chính xác/sát thương Panicked hoặc rủi ro mất lượt Broken.

#### Loom of Last Breaths

- **ID:** `loom-of-last-breaths` · Mới · **Lối xây dựng:** Hồi HP khẩn cấp
- **Chỉ số:** MAG S(18,26); HP S(45,16).
- **Kiểu kích hoạt:** Hồi chiêu — 3 lượt người mang.
- **Cơ chế:** Sau khi skill thực sự hồi HP cho thành viên có không quá 35% HP tối đa lúc bắt đầu nhận hồi, chọn người đủ điều kiện có tỷ lệ HP trước hồi thấp nhất, hồi thêm 12% HP cơ bản của họ và cấp lá chắn bằng 10% HP cơ bản của họ.
- **Xử lý:** Giữ CD 3 lượt người mang và chỉ số. Chụp tỷ lệ HP của những người nhận ban đầu ngay trước phần hồi thông thường; trong những người còn sống thực sự được hồi, chọn tỷ lệ trước hồi nhỏ nhất, hòa thì theo thứ tự đội. Chọn một người nhận mỗi hành động thông thường, không đơn giản chọn slot gặp đầu tiên. Hồi thêm/lá chắn tạo thành một gói kết chuỗi; nếu cả hai đều không tạo hồi phục/bảo vệ thực tế thì không bắt đầu CD. Crit/hồi dư của phần hồi gốc không thay đổi lượng cộng cố định hay ưu tiên cứu dựa trên HP trước hồi. Món này cứu bệnh nhân ban đầu nguy cấp nhất, khác Half a Chalice chọn đồng đội khác có HP thấp nhất sau hồi.

#### Heart of the Furnace

- **ID:** `heart-of-the-furnace` · Mới · **Lối xây dựng:** Tích thương tích từ địch thành bùng nổ lửa

- **Cơ chế:** Sau Heatburst, mỗi địch còn sống trúng đòn có 80% nhận Burning.
- **Thông số bậc 0 (mô tả trong game):** +18 attack or +28% of base attack, whichever is greater in magnitude. +10 defense or +16% of base defense, whichever is greater in magnitude. Store HP lost to direct attacks as Heat. At 15% of base max HP, spend it to strike all reachable enemies for 65% of base Attack as fire damage. Each hit has 80% chance to apply Burning (3 per room).
- **Thông số +1 (mô tả trong game):** +22 attack or +35% of base attack, whichever is greater in magnitude. +12 defense or +20% of base defense, whichever is greater in magnitude. Store HP lost to direct attacks as Heat. At 15% of base max HP, spend it to strike all reachable enemies for 81.25% of base Attack as fire damage. Each hit has 80% chance to apply Burning (3 per room).

#### Dead King's Standard

- **ID:** `dead-kings-standard` · Mới · **Lối xây dựng:** Bảo vệ chuyển thành tấn công

- **Cơ chế:** Sau đỡ đòn bắt buộc, đánh dấu kẻ tấn công: cả đội tăng 20% sát thương trực tiếp đến hết lượt kế tiếp của người mang; không áp dụng DoT.
- **Thông số bậc 0 (mô tả trong game):** +16 defense or +26% of base defense, whichever is greater in magnitude. +45 max HP or +16% of base max HP, whichever is greater in magnitude. After you intercept an enemy attack, mark its attacker with Marked; your party deals 20% more direct damage to it through your next turn (1 turn) (3-turn cooldown).
- **Thông số +1 (mô tả trong game):** Không thể nâng tại Forge.

#### Vessel of the Black Tide

- **ID:** `vessel-of-the-black-tide` · Mới · **Lối xây dựng:** Phối hợp nhiều DoT

- **Cơ chế:** Giữ Poison I lên người mang, phục hồi đầu lượt nếu bị xóa mà không hạ cấp Poison mạnh hơn. Khi đang Poison và sẵn CD, đầu lượt gây burst 70%, +1 100% MAG cơ bản và gán Poison cùng cấp.
- **Thông số bậc 0 (mô tả trong game):** +20 magic power or +28% of base magic power, whichever is greater in magnitude. While equipped, keep yourself Poisoned I and restore it at turn start if cleansed. At turn start while Poisoned, strike for 70% of base Magic Power and apply matching Poison rank (Poisoned / Poisoned II / Poisoned III) for 2 ticks (3-turn cooldown).
- **Thông số +1 (mô tả trong game):** +25 magic power or +35% of base magic power, whichever is greater in magnitude. While equipped, keep yourself Poisoned I and restore it at turn start if cleansed. At turn start while Poisoned, strike for 100% of base Magic Power and apply matching Poison rank (Poisoned / Poisoned II / Poisoned III) for 2 ticks (3-turn cooldown).

#### Clock Without Hands

- **ID:** `clock-without-hands` · Mới · **Lối xây dựng:** Bùng nổ hồi chiêu

- **Cơ chế:** Giảm CD chỉ khi có skill thường khác đang hồi; vẫn hoàn 30% MP thực trả nếu không có, CD4.
- **Thông số bậc 0 (mô tả trong game):** +25 max MP or +20% of base max MP, whichever is greater in magnitude. After a paid ordinary skill, refund 30% of its MP cost. If another ordinary skill is on cooldown, shorten the other cooldowns by up to 2 turns (4-turn cooldown).
- **Thông số +1 (mô tả trong game):** Không thể nâng tại Forge.

#### Crown of the Unburied

- **ID:** `crown-of-the-unburied` · Mới · **Lối xây dựng:** Vòng đời summon
- **Chỉ số:** MAG S(18,26); MP S(25,20).
- **Kiểu kích hoạt:** Hồi chiêu — 3 lượt người mang.
- **Cơ chế:** Khi summon sở hữu chết do sát thương từ địch hoặc dùng hết hành động, đánh một kẻ địch hợp lệ bằng sát thương được quy định rõ là phép 90% P và cấp người mang lá chắn 12% H.
- **Xử lý:** Giữ CD 3 lượt người mang và bộ chỉ số hiện có. P là max(base Attack, base Magic Power); loại sát thương phép đã quy định được ưu tiên bất kể chỉ số nào lớn hơn. Hỗ trợ vòng đời thực của summon Summoner lẫn Shadow Clone của Ninja; G=0 cơ bản của Ninja không được khiến đòn đặc trưng bằng không. Không kích hoạt khi thay thế, giải tán hay dọn summon lúc kết thúc giao chiến. Chọn xác định một kẻ địch còn sống có thể chọn mục tiêu; chủ phải sống. Đòn đánh và lá chắn là một lần kích hoạt kết chuỗi, không phải hành động summon bổ sung hay tăng vụ nổ khi chết. Summoner hưởng cả MAG và MP; Ninja hưởng MP và đòn theo P từ vòng đời, không hưởng MAG, nên UI cần phản ánh trung thực mức phù hợp một phần đó.

## Mô tả không khí cho Artifact mới

Mô tả chỉ chứa nội dung không khí; văn bản cơ chế được sinh từ dữ liệu hiệu ứng.

| Artifact | Mô tả |
|---|---|
| Chipped Cleaver | Vết mẻ trên lưỡi khớp với một chiếc xương sườn chưa bao giờ được tìm thấy. |
| Padded Bracer | Lớp đệm được thay thường xuyên; máu bên dưới thì không. |
| Soot-Stained Lens | Một ngón cái đã lau một vòng tròn nhỏ qua lớp bồ hóng. |
| Stitched Purse | Mỗi đồng xu đều phải đi qua đường khâu nơi dây rút đã đứt. |
| Copper Prayer Bead | Chỉ còn một hạt, mòn phẳng giữa ngón trỏ và ngón cái. |
| Split Hourglass | Cả hai nửa đều chứa cát; giữa chúng chẳng còn lỗ thông nào. |
| Linen Wrist Wrap | Mép sạch luôn được gấp vào trong sau mỗi lần dùng. |
| Iron Heel | Thợ giày tính tiền đinh gấp đôi, còn chiếc giày thì không lấy tiền. |
| Surgeon's Hook | Cán bóng nhẵn ở chỗ đáng lẽ phải được găng tay che phủ. |
| Grave Salt Vial | Nút đã được niêm kín trước khi cái tên bị cạo đi. |
| Executioner's Whetstone | Chỉ phần giữa viên đá từng chạm vào lưỡi kiếm. |
| Oathkeeper's Buckle | Lưỡi khóa bị bẻ đóng quanh một sợi đai cắt từ phía trong. |
| Cracked Bloodstone | Vết nứt sẫm hơn khi ép vào một vết thương. |
| Hollow Reed | Thứ bên trong ống sậy đã bị lấy ra bằng một đoạn dây thép. |
| Second-Hand Dial | Chiếc kim mắc vào cùng một vết xước sau mỗi vòng. |
| Ashbound Brooch | Chiếc ghim còn nguyên; tấm vải phía sau thì không. |
| Alchemist's Stopcock | Van chỉ xoay được khi chiếc bình được dốc ngược. |
| Mourner's Bell | Quả lắc chuông được quấn bằng một dải tay áo đen. |
| Tethered Needle | Một đoạn chỉ vẫn buộc vào đốt xương ngón tay. |
| Warden's Key | Nó không mở được ổ khóa nào mà người giữ chịu cho xem. |
| Ember Wick | Sáp được đổ quanh một sợi bấc đang cháy. |
| Binding Spool | Đầu chỉ rời kéo ngược lại khi cuộn chỉ được đặt xuống. |
| Ossuary Lantern | Một chiếc răng được gắn ở chỗ đáng lẽ đặt bấc. |
| Red Glass Ampoule | Màu đỏ trong thủy tinh không thể cạo đi. |
| Pallbearer's Chain | Các mắt xích mòn mỏng tại bốn điểm cách đều nhau. |
| Hourkeeper's Eye | Đồng tử chỉ về phía kẻ vừa cử động. |
| Surgeon's Ledger | Lề sổ ghi lại bàn tay nào đã giữ yên bệnh nhân. |
| Sealed Retort | Mặt trong chiếc nắp có một tay cầm. |
| Mirrored Buckle | Ảnh phản chiếu cho thấy mặt sau của chiếc khóa. |
| Famine Cup | Mặt trong sạch ở những chỗ lưỡi có thể với tới. |
| Choirmaster's Baton | Nhịp cuối được đánh dấu bằng một vết lõm trên gỗ. |
| Leaden Mantle | Vai áo được gia cố sau khi lớp lót đã rách. |
| Borrowed Breath | Miệng bình vẫn còn ướt. |
| Sleepless Watch | Chiếc đồng hồ không có mặt, chỉ có rãnh do ngón cái để lại. |
| Loom of Last Breaths | Con thoi được đẽo vừa một bàn tay không bao giờ mở ra nữa. |
| Heart of the Furnace | Vỏ ngoài lạnh, trừ dọc theo đường ráp. |
| Dead King's Standard | Cán cờ được sửa ở chỗ từng bị bẻ gãy trên đầu gối. |
| Vessel of the Black Tide | Một vạch sẫm đánh dấu mực chất lỏng cao nhất từng dâng tới. |
| Clock Without Hands | Các con số còn đó; những chiếc kim đã được tháo ra cẩn thận. |
| Covenant of Ashes | Các chữ ký còn nguyên ở nơi phần còn lại của trang giấy đã cháy. |
| Crown of the Unburied | Vành trong mang những cái tên viết chồng lên nhau. |
| Festering Reliquary | Nắp đã được niêm kín trước khi kẻ nằm trong cuối cùng ngừng cử động. |

## Quy ước nguồn tự gây trạng thái

### Festering Reliquary: nội tại chính kháng DoT

Khi được trang bị trên người còn sống, giảm 30% mọi tick sát thương định kỳ từ trạng thái nhận vào,
bất kể nguồn: địch, bản thân, skill, vật phẩm, nội tại, Ability hay Artifact. Bao gồm
Poisoned, Burning, Acid Burn, Bleeding, Agony, Hexed và mọi tick trạng thái gây sát thương hợp lệ về sau.
Phân loại DoT theo nguồn trạng thái định kỳ của sự kiện sát thương, không theo loại độc/lửa/chảy máu;
hit độc hay lửa trực tiếp không đủ điều kiện. Giảm sát thương không xóa DoT, ngăn
áp dụng, rút thời lượng, giảm stack hay làm yếu phần debuff không gây sát thương của trạng thái.
Hao hụt sinh tồn, hiến tế và chi phí HP trực tiếp không phải DoT.

Áp hệ số 0.70 lên sát thương còn lại sau phòng thủ/kháng DoT thông thường và
các giảm sát thương khác đã áp dụng, trước khi lá chắn hấp thụ và trừ HP; làm tròn một lần
ở bước làm tròn sát thương cuối của luồng sát thương dùng chung. Nhiều bản trên cùng người mang
chỉ áp dụng nội tại có tên này một lần, giữ mức giảm 30% thay vì 60% hay 51%. Nguồn kháng
DoT độc lập khác, nếu có, giữ hành vi riêng và kết hợp theo phép nhân tại
bước này. Giới hạn giảm sát thương hành động trực tiếp từ Artifact không áp dụng cho nội tại
chỉ kháng DoT này. Lưu hệ số trong dữ liệu, tuyệt đối không hardcode ID Artifact trong bộ xử lý sát thương.

Bảo vệ không có số lần kích hoạt, kiểm tra xác suất hay hồi chiêu và vẫn hiệu lực khi
lời nguyền không áp dụng được hoặc bị mất lượt. Chỉ ảnh hưởng người mang: DoT sao chép lên địch giữ
nguyên toàn bộ tính toán sát thương thông thường. Nội tại không làm thỏa hay chặn sự kiện tự áp dụng
quyết định phát tán, và tick đã giảm sát thương không thể kích hoạt phát tán khác.

Festering Reliquary cần sự kiện áp dụng thành công, không phải listener chung 'người mang có DoT' hay
'khi chịu sát thương DoT'. Sự kiện mang `originArtifactId`, `originWearerId`,
`activationToken` duy nhất, nhóm trạng thái gốc, bậc, số stack cấp và kết quả áp dụng. Chỉ
thực hiện một lần phát tán từ lần tự áp dụng khớp với kích hoạt hiện tại. Ghi nhận
trạng thái bản thân, CD/trạng thái lần kiểm tra cuối và kết quả áp dụng lên địch trong một giao dịch được lưu.

Làm mới/thêm stack hữu ích từ kích hoạt này có thể phát tán; áp dụng bị chặn hoàn toàn
hoặc nhóm đã đạt cùng mức cường độ, stack và trần thời lượng mà không thay đổi gì thì không.
Không suy nguồn từ trạng thái đã có. Nếu nguồn khác sở hữu bậc mạnh hơn hiện tại,
giữ quy nguồn cường độ bình thường; sự kiện áp dụng của lần làm mới mới thành công
vẫn mang chính token kích hoạt này mà không gắn lại nhãn nguồn sát thương cũ.
Sao chép lên địch áp dụng DoT cơ bản vừa chọn trong 2 lần tick, không sao chép bậc mạnh hơn cũ,
stack thêm hay thời lượng còn lại từ nguồn khác trên người mang. Giới hạn thời lượng của boss có thể
rút ngắn thời lượng yêu cầu. Không có CD hay giới hạn lượt dùng theo phòng thứ hai cho gói sao chép.

Không Artifact hủy trạng thái có hại phổ quát hay Ability cũ nào ngăn lần tự áp dụng
bị nguyền lên người mang: các bảo vệ đó được định nghĩa cho nguồn từ địch. Miễn nhiễm trạng thái rõ ràng
vẫn có thể chặn. Kiểm tra 60% dùng RNG đã lưu đúng một lần và chỉ chọn ngẫu nhiên nhóm
sau khi thành công; sáu trọng số bằng nhau cho mỗi nhóm xác suất vô điều kiện 10%
mỗi lượt theo lịch trước quy tắc miễn nhiễm/nhóm. Trạng thái phòng mới bắt đầu bằng CD bình thường mới,
còn quay lại cùng phòng khôi phục đồng hồ/trạng thái lần kiểm tra cuối đã dùng.

## Ví dụ xây dựng đội hình

| Lối xây dựng | Bộ trang bị ví dụ | Cách chơi |
|---|---|---|
| Tận dụng Poison | Venomous Dagger, Censer of Ash, Serpent Ring | Phân bổ số lần gây Poison hữu hạn, khai thác độ phủ debuff thực tế rồi chuyển Poison sau khi hạ địch |
| Kết liễu bằng Bleeding | Sharp Claw, Surgeon's Hook, Red Glass Ampoule | Tạo Bleeding, kéo dài nó, quyết định lúc tiêu stack thay vì giữ tick |
| Bảo hộ | Warden's Key, Guardian's Unburnt Ember, Dead King's Standard | Canh CD giảm sát thương nhận thay và tăng tấn công cho đội; dành hồi phục bản thân hữu hạn cho đòn nguy hiểm |
| Quản lý tài nguyên | Ring of Focus, Small Mana Gem, Arcane Core | Dành hồi phục đánh thường hữu hạn, giảm MP ròng trả cho skill và hồi phần lớn hơn khi đòn có trả MP hạ được địch |
| Hồi HP cho người chịu trạng thái | Surgeon's Ledger, Vigil Cloth, Tethered Needle | Canh thanh tẩy mạnh có CD trong khi phân bổ ổn định tinh thần và lá chắn giới hạn theo phòng |
| Tái tạo lá chắn | Heart of Stone, Mirrored Buckle, Armor of Wholeness | Tách hấp thụ trước hit, tái tạo lá chắn bị phá và bảo vệ nhờ giữ HP khỏe |
| Chỉ huy summon | Binding Spool, Choirmaster's Baton, Crown of the Unburied | Bảo vệ summon bị thương, định kỳ tăng đầu ra sát thương/hồi trực tiếp đã liệt kê và buff totem bằng nửa tỷ lệ và phản ứng theo vòng đời của chúng, không cho thừa hưởng Artifact hàng loạt |

Đây là ví dụ, không phải bộ trang bị hay phần thưởng cộng thêm. Trang bị nhận đòn thay và summon cần skill thực sự
cung cấp những cơ chế đó. Tag thể hiện mức phù hợp và không bao giờ hardcode ID class.

## Phân phối và tiến trình

Giữ đường cong độ hiếm, số lượng thưởng event và phần thưởng đặc biệt của event hiện có. Chọn độ hiếm
trước rồi mới chọn món hợp lệ trong độ hiếm đó để việc thêm món không tự thay đổi
xác suất độ hiếm. Cờ bị nguyền và quy tắc ép trang bị hiện tại vẫn áp dụng khi chọn
món bị nguyền; không trình bày như có thể tự do vứt bỏ. Các món bị nguyền mới tham gia cùng
tập hợp lệ với món bị nguyền cũ theo quy tắc nguồn hiện tại.

Giữ nguyên chính xác `restrictedDropSources` và `escapesLeaveAmbush` của Waystone Shard. Giữ
phần thưởng event chỉ định tên, điều kiện hiến tế Artifact, quy tắc gỡ đồ bị nguyền, kiểm tra founder
bằng script và tham chiếu nhật ký/cốt truyện. Không âm thầm thay phần thưởng chỉ định trong truyện
bằng món mới thêm. Mô tả kể chuyện của món cũ giữ nguyên; chỉ cơ chế thay đổi.

Tập món lớn hơn thực sự làm giảm tần suất của từng món cụ thể, kể cả
món giới hạn nguồn trong tập độ hiếm hợp lệ đã mở rộng. Đo mức pha loãng đó, đặc biệt
với kết thúc trốn thoát có điều kiện, trước khi phát hành. Mọi đề xuất đổi xác suất xuất hiện
của món cốt truyện phải được ghi riêng, không giấu trong cân bằng giao chiến.

Không tăng slot cá nhân hay số lượng phần thưởng. Scaling cần giúp Common đầu game
vẫn dùng được trong khi cơ chế độ hiếm cao hơn cạnh tranh cùng slot. Không làm
Rare lỗi thời chỉ vì tầng sâu hơn nhân mọi chỉ số của địch.

## Quy ước UI và dữ liệu

Hiển thị trực tiếp loại, bằng tiếng Anh, cùng lượng chỉ số tăng đã tính và mô tả quy tắc được sinh:

> **Venomous Dagger (Relic) — Rare**
> Attack +16
> Sau khi hành động của bạn lần đầu gây mất HP của địch, áp dụng Poison I trong 2 lần tick lên kẻ địch đó.
> Số lần kích hoạt còn lại trong phòng: 2/3. Kháng trạng thái được áp dụng.

> **Quickcharge Rune — Rare**
> Sau khi skill có tiêu hao MP của bạn áp dụng thành công trạng thái có hại, giảm 1 CD đang hoạt động của skill đó.
> Hồi chiêu: còn 1 lượt người mang. Thời gian hồi chiêu: 2 lượt người mang.

Màn chi tiết hiển thị lượt dùng/mức sẵn sàng hiện tại; trang bị/thay thế so sánh chênh lệch chỉ số thực đã tính,
bao gồm giới hạn tổng hợp. Ghi log kết quả thực với tên nguồn. Không thêm nút kích hoạt,
màn xác nhận hay chọn mục tiêu thủ công. Giữ gợi ý phím sinh tự động, phân trang và
bố cục terminal tối thiểu. Nội dung cốt truyện tách riêng văn bản cơ chế.

Mô hình hóa thời gian bằng hợp loại trừ, không dùng các trường tùy chọn có thể chồng lấn:

```ts
type ArtifactLimiter =
  | { mode: "roomUses"; maxUses: 1 | 2 | 3; oncePerRound?: true }
  | { mode: "ownerTurnCooldown"; turns: 1 | 2 | 3 | 4 };
```

Quy tắc minh họa cho Venomous Dagger:

```json
{
  "key": "venom",
  "trigger": "afterOwnerAction",
  "sourceFilter": "directSkill",
  "conditions": [{ "kind": "removedEnemyHp" }],
  "target": "firstSurvivingHpDamagedEnemy",
  "limiter": { "mode": "roomUses", "maxUses": 3 },
  "actions": [
    { "kind": "applyStatus", "statusEffectId": "poisoned", "remainingTicks": 2 }
  ]
}
```

Quy tắc hồi chiêu dùng `limiter: {mode: "ownerTurnCooldown", turns: 2}` thay thế. Cổng tùy chọn
`oncePerRound` được Guardian's Unburnt Ember và Oathkeeper's Buckle dùng để phân nhịp lượt dùng trong phòng; nó không bao giờ
hoàn lại các lượt dùng đó. Không có bộ đếm tổng số lần `perCombat` hay chế độ hồi lượt bổ sung. Một lần kích hoạt
có thể chứa một gói hệ quả nhưng cả gói dùng chung một giới hạn và được thực hiện một lần.
Chỉ số thường trực, nội tại sát thương/giảm sát thương/cho phép vượt trần liên tục và bất lợi nằm ngoài quy tắc kích hoạt.

Dùng trigger, điều kiện và thao tác có kiểu dữ liệu, không dùng script nhúng hay nhánh theo ID nội dung.
Mọi giá trị, ngưỡng, giới hạn thời gian và trần tổng hợp nằm trong dữ liệu. Kiểm tra tính
loại trừ và khoảng hợp lệ của giới hạn, nhóm trạng thái đã biết, mục tiêu hợp lệ, hạn buff và tổ hợp
nguồn được hỗ trợ. Thêm tag vai trò ngữ nghĩa ổn định để rà soát danh mục, không dùng để điều phối engine.

Đóng băng kiểu hiệu ứng dùng chung Artifact/Ability hiện tại vào luồng tương thích cũ trước khi
đưa quy tắc Artifact mới vào. Dữ liệu Ability, tổng hợp, thứ tự RNG, mở khóa và ngữ nghĩa kích hoạt
giữ hành vi hiện tại khi không có trang bị Artifact. Test nhiều nguồn phải chứng minh
trần mới chỉ áp dụng lên phần đóng góp Artifact. Skill class thông thường giữ nguyên.

## Lưu trạng thái và chuyển đổi save

Lưu sổ lượt dùng theo thể hiện tầng/phòng, đồng hồ lượt theo lịch của người mang, số lượt dùng trong phòng
hoặc mốc sẵn sàng của từng quy tắc, buff đang chờ và lá chắn/trạng thái có quy nguồn. Lưu sau
thay đổi đã được xác nhận, không đợi phát xong hoạt ảnh. Khôi phục log đang chờ không thực thi lại nó.
Pha địch, thanh HP boss hay trận thứ hai trong phòng không bao giờ tạo sổ thời gian mới.

Các bản trùng dùng chung quy tắc theo người mang và ID Artifact. Gỡ hay thay món xóa
buff đang chờ hoạt động và phần lá chắn của nó, không xóa lượt dùng đã tiêu hay bảo vệ
của nguồn khác. Nếu món quay lại trong phòng đó, khôi phục số lần đã dùng/mức sẵn sàng. Di chuyển
giữa các phòng đã thăm lưu và khôi phục bản ghi từng phòng độc lập. Vẫn không cho đổi
trang bị thông thường trong giao chiến.

Giữ ID, tên, phần thưởng bằng script, hạn chế nguồn, cờ điều kiện trốn thoát
và lời nguyền hiện tại. Tính lại bộ chỉ số mới khi chuyển save và giới hạn HP/MP hiện tại mà không cấp
hồi phục. Gói đã khai báo phiên bản 1.3.0; chọn mốc chuyển đổi thực sự mới hơn
nếu đã có save mang phiên bản đó.

Với save cũ được tải khi đang ở trong phòng, khởi tạo quy tắc giới hạn theo phòng là đã dùng hết cho phòng đó
và quy tắc hồi chiêu ở CD 4 tính từ đồng hồ đã tải. Sau bốn lượt theo lịch đó của người mang,
hành vi CD bình thường theo từng món bắt đầu. Phòng mới dùng trạng thái sẵn sàng bình thường. Chính sách
tương thích trong một phòng này tránh cấp lại phần thưởng hữu hạn khi chuyển đổi; mô tả nó trong
ghi chú phát hành. Save mới khôi phục chính xác lượt dùng và CD mà không cần điều chỉnh này.

## Các khu vực triển khai

| Khu vực | Thay đổi cần thiết |
|---|---|
| JSON danh mục và cân bằng | Bộ chỉ số mới, mọi định nghĩa kích hoạt, giới hạn loại trừ, trần, tag mô tả |
| Kiểu dữ liệu và bộ nạp | Giữ cấu trúc Ability cũ; kiểm tra schema mới; sinh mô tả chỉ số/kích hoạt |
| Sự kiện engine | ID hành động, HP thực thay đổi, thực thi có trả chi phí, điều kiện có kiểu không nội suy chuỗi, đồng hồ lượt người mang |
| Xử lý sát thương và trạng thái | Lá chắn, nguồn kết chuỗi, điều chỉnh theo hành động, quy tắc nhóm/stack trạng thái thông thường |
| Vòng đời phòng và save | Sổ phòng ổn định, không reset theo vòng đấu/giao chiến, chuyển save và hành vi tải lại chính xác |
| UI và game editor | Lượt dùng trong phòng còn lại, CD theo lượt người mang, so sánh thay thế, chỉnh quy tắc và log chính xác |
| Đồng bộ docs | Sinh danh mục đã triển khai và quy tắc số từ JSON cuối cùng |

## Kiểm chứng và nghiệm thu thiết kế

Đây là đề xuất thiết kế, chưa phải gameplay đã triển khai hay kết quả cân bằng đo được.

| Kiểm tra | Bằng chứng cần có |
|---|---|
| Danh mục | Đúng 101 ID riêng biệt; giữ cả 59 tên/ID hiện có với thay đổi tier tường minh bên dưới; thêm 42 món; tổng độ hiếm 18/36/33/14; 8 lời nguyền |
| Schema thời gian | Mỗi lợi ích kích hoạt có đúng một giới hạn; số lượt theo phòng 1-3 và CD 1-4; cổng một lần mỗi vòng đấu của Guardian's và Oathkeeper's không bao giờ reset lượt dùng trong phòng; không có bộ đếm tổng theo giao chiến |
| Ngữ nghĩa phòng | Vòng đấu mới, trận thứ hai, pha boss, tải lại và vào lại cùng phòng không hoàn lượt dùng trong phòng |
| Ngữ nghĩa CD | CD 1 đến CD 4 tại và giữa các lượt người mang; vẫn tiến khi choáng/mất lượt vì Fear, không tiến do lượt đơn vị khác hay hiệu ứng kích hoạt |
| Giao dịch kích hoạt | Trượt, miễn nhiễm, kháng, đầy tài nguyên, mục tiêu mất hợp lệ, hành động bị hủy, thiếu MP/HP và buff đang chờ |
| Tách biệt nguồn | AoE, nhiều hit, DoT, summon, phản đòn, vật phẩm và hiệu ứng kết chuỗi của Artifact không được nhân số lần hay đệ quy trigger thông thường |
| Traveler's Ration | Satiety 49/50/51 trước hao hụt phòng; hồi/giảm loại trừ nhau; nhiều bản trên đội; hoàn tất không giao chiến; đầy HP; tải lại/vào lại; hao hụt 10→8 và 5→4 |
| Festering Reliquary | Luôn giảm 30% DoT từ mọi nguồn kể cả bản thân; nhiều bản chỉ bảo vệ một lần; thứ tự trước lá chắn/làm tròn cuối; bản sao trên địch gây sát thương đầy đủ; loại hit độc/lửa trực tiếp; thành công/thất bại 60%, chọn sáu nhóm, thời lượng 2 tick, một kiểm tra/lượt người mang, mất lượt, tự áp dụng bị chặn, xác suất trên địch bảo đảm nhưng kiểm tra miễn nhiễm, nguồn DoT không liên quan, làm mới hữu ích, trần stack, tick gây chết và lưu/tải |
| Chuyển save | Tải save cũ giữa phòng, save mới đã dùng ngân sách phòng, buff đang chờ, CD sẵn sàng và trận thứ hai đều tiếp tục đúng |
| Scaling chỉ số | Mọi class ở đầu, giữa và cuối cấp; tấn công cơ bản bằng zero; sàn HP tối đa khi bị nguyền; trần Defense/Speed/chi phí |
| Khác biệt | Với mọi cặp cùng tier, ghi quyết định chiến thuật khác nhau; loại cặp chỉ khác số hay giới hạn |
| Worn Wooden Shield | Mọi class không cần nhận thay hoặc Artifact khác; hit đơn mục tiêu vật lý/phép; chặn6%H / trần40%; D100 đã chặn25 thì chỉ chặn thêm15; một hit/hành động; hụt/miễn nhiễm/zero/hết trần không CD; trước hấp thụ lá chắn; loại AoE/DoT |
| Half a Chalice | Đơn mục tiêu dùng 35% hồi hữu hiệu không crit cơ sở; hồi đội dùng 35% trung bình các thành viên còn sống được nhắm, kể cả người đầy HP đóng góp zero; mục tiêu hồi thêm từ hồi đội có thể đã nhận hồi gốc; loại người mang khỏi lựa chọn thêm; crit/hồi dư, tổng hợp nhiều hiệu ứng, hòa, một lần/hành động và không đệ quy/tiêu vô ích |
| Guardian's Unburnt Ember | HP đồng đội dưới/bằng/trên 50%; nhận đòn thay bảo đảm khi đủ điều kiện; 1/vòng đấu và 3/phòng qua nhiều trận; hồi sau hành động 1% HP tối đa cơ bản + 50% HP thực mất do nhận thay; giảm sát thương/lá chắn/nhiều hit/trượt/gây chết; tránh lặp nhận thay thông thường và lưu/tải |
| Runner's Ankle Cord | SPD địch thấp/bằng/cao hơn trước hit kết liễu; lọc nguồn hạ trực tiếp; CD 2; một stack/hành động; hai stack cộng (+40% Attack cơ bản, +2 SPD); trần/không làm mới; thứ tự lượt vòng sau; xóa cuối giao chiến và lưu/tải |
| Surgeon's Hook | Trần toàn cục 5; người đang trang bị thêm stack thứ sáu bằng nguồn của mình; CD kích hoạt 3 và tùy chọn thêm từ năm lên sáu; nhiều bản không cho stack thứ bảy; nguồn khác/làm mới/gỡ giữ stack thứ sáu đã có; kháng và trường hợp không thay đổi |
| Grave Salt Vial | Không điều kiện Poison; danh sách cho phép chính xác; thể hiện được bảo vệ ghi đè ID cho phép; buff thông thường so với buff pha/tích lực/shell/enrage trên Elite/Boss; phải thực sự xóa |
| Executioner's Whetstone | Chỉ skill hạ địch; CD hoạt động bằng 0 so với dương; bỏ qua đánh thường/không CD; không chuyển sang skill khác; giảm CD ultimate không hồi số lượt dùng hữu hạn |
| Oathkeeper's Buckle | Aggro cao nhất/hòa trước hit; đồng đội khác dưới/đúng 50%; mất HP thực; lá chắn 15% HP hiện tại của người mang sau hành động; 1/vòng đấu, 3/phòng |
| Cracked Bloodstone | min(50% MP hiện tại, 15% MP tối đa hiện tại); 2 HP lá chắn/MP; trần phần cấp riêng 50% HP tối đa hiện tại; phần cấp thường giữ 30% H; làm tròn, giữ chỗ và dung lượng tránh lãng phí MP |
| Second-Hand Dial | Nền +15% vẫn còn khi CD; không SPD; CD có điều kiện 3 tạo +25/+30/+40%; chỉ phần nền/hit trượt không bao giờ tiêu CD; chụp trạng thái sẵn sàng nhiều mục tiêu |
| Bloodthirsty Blade | Hồi đủ 10% H đã hứa sau hồi phục hiện có; không tính lượt khi bị chặn/chỉ hồi một phần; Sharp Claw 2 tick đơn độc không đủ điều kiện lượt sau, khác thiết lập 3 tick thông thường/canh nhịp đội; ít nhất 2 tick Bleeding còn lại; tiêu một tick của cả nhóm, không phải một stack; thời lượng+hồi thực hiện nguyên tử; không hồi đệ quy |
| Phantom Step | Trượt/né thông thường không tiêu CD; nếu không thì bảo đảm né một hit đơn mục tiêu có thể né; hit sau/debuff độc lập/AoE giữ nguyên; một token đánh trả; không kích hoạt kép từ né thông thường |
| Famine Cup | Giảm chi phí khi MP thấp CD 2; không hồi MP từ vật phẩm tiêu hao của bản thân, đồng đội, vật phẩm toàn đội hay trạng thái định kỳ bắt nguồn từ vật phẩm; hiệu ứng vật phẩm khác hợp lệ; hồi từ skill/trang bị/nghỉ không đổi |
| Resonant Tuning Fork | Phép diện rộng hợp lệ đánh dấu một lần; không tiêu trong cùng gốc hành động; dùng được với một pháp sư; giữ chỗ/tiêu cho toàn hành động chỉ phép; snapshot Censer, miễn nhiễm, trượt, chết và hết hạn |
| Choirmaster's Baton | Kiểm tra đầu lượt khi sẵn sàng và có summon; CD3, cửa sổ[T,T+1), sẵn sàng lại T+3; không summon không CD; thứ tự summon nhanh; N1/2/3 cho25/30/35% damage/heal và12.5/15/17.5% buff totem; aura về thường khi hết; không giữ tới hành động sau; nổ gốc chỉ trong cửa sổ; loại DoT/HoT/xác suất; bản sao/lưu/tháo lại không reset CD |
| Warrior's Necklace | Mất HP từ địch và sống sót; buff đáp trả hữu hạn; không phụ thuộc đồng đội hồi HP; không chuẩn bị từ DoT/chi phí tự trả; hết hạn hoặc tiêu một lần, kể cả nhiều hit |
| Ashbound Brooch | Tank vật lý G=0 lẫn tank phép nhận sát thương lửa theo P mà chỉ số scaling không ghi đè loại sát thương đã quy định; cần trạng thái có hại; không thêm Burning hay chuỗi kích hoạt |
| Phân tier đã sửa | Tổng 18/36/33/14, bảng tier mười ID tường minh, giữ phần thưởng cốt truyện chỉ định món và tám lời nguyền chia 4 Rare/3 Unique/1 Epic |
| Chất lượng điều kiện | Không có chuỗi xoay đánh thường→skill/hỗ trợ→thưởng chung chung; chỉ bốn chuyên biệt đánh thường đã chỉ rõ; buff, hồi HP, thanh tẩy và giảm Fear cần thay đổi trạng thái thực |
| Hạch toán MP | Quy đúng chi phí thực trả; hoàn/chuyển kết hợp tối đa 80% chi phí hành động; hành động miễn phí hay không đổi trạng thái không nuôi hoàn theo chi phí |
| Cốt truyện | Nguồn Waystone giới hạn và kiểm tra trốn thoát; phần thưởng chỉ định, ép trang bị và gỡ lời nguyền vẫn hoạt động |
| UI | Phân biệt rõ phòng/lượt; bộ đếm và CD khớp trạng thái; giữ terminal tối thiểu và ngữ pháp gợi ý phím |

Khi triển khai gameplay sau này, chạy toàn bộ test, typecheck, đồng bộ docs và mô phỏng UI theo seed.
Với lần sửa chỉ tài liệu, kiểm tra cấu trúc danh mục, khoảng thời gian, câu chữ cũ và liên kết.

Đường cong guard hiện tại chưa có bộ Artifact và chưa có hao mòn tài nguyên qua tầng, nên thêm tình huống ghép cặp:
không trang bị, một món, ba slot không liên quan, phối hợp chủ đích và tổ hợp đối kháng với
Ability cũ. Dùng cùng seed/đội/cấp/chính sách; đo sát thương, sống sót, hồi HP hữu hiệu,
MP tiêu, kích hoạt thành công/bị chặn/lãng phí, cạn ngân sách phòng và thời gian chờ CD.
Bao gồm trận thường, guard, trận kéo dài và tuyến nhiều phòng. Dùng chính sách
hiểu cơ chế được cung cấp và báo cáo chính sách đã chạy.

Hiệu ứng giới hạn theo phòng nên tạo bùng nổ mỗi lần dùng lớn hơn hồi phục CD ngắn có mức tiếp cận tương đương.
CD 1 thường xuyên nên lợi ích vừa phải; CD 4 có thể tác động lớn hơn hoặc
điều kiện mạnh hơn. Chỉ CD dài hơn không tạo bản sắc món mới. Hồi phục lặp
qua CD là có chủ đích; loại bộ trang bị nếu câu giờ làm áp lực địch và Fear trở nên không đáng kể mà không
phải trả giá có ý nghĩa. Điều chỉnh trong hai loại giới hạn thay vì thêm trần thứ ba ẩn.

Review Common/Rare/Unique/Epic quanh cấp 8/23/38/60, cộng các đột biến cộng phẳng đầu game và khả năng
giữ giá trị cuối game. So sánh đóng góp chính, không dùng một điểm sức mạnh hư cấu duy nhất. Đánh dấu build áp đảo
phổ quát và điều tra phối hợp mạnh quá hai lần trang bị không liên quan tương đương. Đồng thời
đo mức pha loãng xác suất món cốt truyện cụ thể sau khi mở rộng tập món theo độ hiếm.

Thứ tự triển khai: tách Ability và thêm thời gian phòng được lưu; triển khai và kiểm chứng
một tập đại diện; chuyển toàn bộ món cũ và thêm món mới; cập nhật editor/UI/docs; sau đó
đo và điều chỉnh toàn danh mục. Cân bằng chỉ số địch là quyết định riêng dựa trên đo lường.

<!-- docs:intent-end -->
