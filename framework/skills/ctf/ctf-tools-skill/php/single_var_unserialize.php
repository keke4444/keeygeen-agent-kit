<?php
class CtfShowUser{
    public $isVip = true;
}

$a = serialize(new CtfShowUser());
echo $a;
echo "\n";  
echo urlencode($a);
?>
