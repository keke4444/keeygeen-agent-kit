<?php
$method = '__wakeup';#这里写魔术方法,比如__wakeup,不要有括号和空格

// 自动补全__
$method = strpos($method, '__') === 0 ? $method : '__' . $method;

echo "查询包含 [$method] 的内置类...\n\n";

$classes = get_declared_classes();
$result = [];

foreach ($classes as $class) {
    try {
        $r = new ReflectionClass($class);
        if ($r->isInternal() && $r->hasMethod($method)) {
            $result[] = $class;
        }
    } catch (Exception $e) {}
}

sort($result);

if ($result) {
    echo "✅ 找到 " . count($result) . " 个类:\n\n";
    foreach ($result as $i => $c) echo "  " . ($i+1) . ". $c\n";
} else {
    echo "❌ 没有找到\n";
}
