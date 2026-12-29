package idgen

import (
	"github.com/bwmarrin/snowflake"
	"sync"
)

// 整个进程共享一个生成器。
var node = sync.OnceValue(func() *snowflake.Node {
	// Application deployments have one active database writer.
	instance, err := snowflake.NewNode(0)
	if err != nil {
		panic(err)
	}
	return instance
})

// Next generates an ID within the current application database.
func Next() int64 { return node().Generate().Int64() }
